const Device = require('../models/Device');
const { DEVICE_OFFLINE_THRESHOLD_MS } = require('../config/constants');
const { createAlertIfEnabled } = require('./notificationService');

function getOfflineThresholdMs() {
  const configured = Number(process.env.DEVICE_OFFLINE_THRESHOLD_MS);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return DEVICE_OFFLINE_THRESHOLD_MS;
}

function computeWaterClarity(turbidityRaw, turbidityConnected) {
  if (!turbidityConnected || turbidityRaw === null || turbidityRaw === undefined) {
    return null;
  }

  const mode = process.env.TURBIDITY_CALIBRATION_MODE || 'pending_physical_testing';
  if (mode === 'pending_physical_testing') {
    return null;
  }

  const adcMin = Number(process.env.TURBIDITY_ADC_MIN);
  const adcMax = Number(process.env.TURBIDITY_ADC_MAX);
  if (
    !Number.isFinite(adcMin) ||
    !Number.isFinite(adcMax) ||
    adcMin === adcMax
  ) {
    return null;
  }

  const rawRatio = (Number(turbidityRaw) - adcMin) / (adcMax - adcMin);
  const clamped = Math.max(0, Math.min(1, rawRatio));
  return Math.round(clamped * 100);
}

function isDeviceOffline(device) {
  if (!device || !device.lastSeenAt) {
    return true;
  }
  return Date.now() - new Date(device.lastSeenAt).getTime() > getOfflineThresholdMs();
}

async function markDeviceOnline(device, ipAddress = null) {
  if (!device) return device;
  device.lastSeenAt = new Date();
  device.connectionStatus = 'ONLINE';
  device.offlineAlertSent = false;
  if (ipAddress) {
    device.ipAddress = String(ipAddress).trim();
  }
  await device.save();
  return device;
}

async function syncDeviceConnectionState(device) {
  if (!device) {
    return true;
  }

  const offline = isDeviceOffline(device);
  if (!offline) {
    if (device.connectionStatus !== 'ONLINE') {
      device.connectionStatus = 'ONLINE';
      await Device.updateOne(
        { _id: device._id },
        { $set: { connectionStatus: 'ONLINE' } }
      );
    }
    return false;
  }

  // Only trigger an offline alert if the device has previously connected (lastSeenAt !== null)
  // and has not already triggered an alert for the current offline episode.
  if (device.lastSeenAt !== null) {
    const claimed = await Device.findOneAndUpdate(
      { _id: device._id, offlineAlertSent: { $ne: true } },
      { $set: { offlineAlertSent: true, connectionStatus: 'OFFLINE' } },
      { new: true }
    );

    if (claimed) {
      await createAlertIfEnabled({
        userId: device.userId,
        deviceId: device.deviceId,
        category: 'DEVICE_OFFLINE',
        severity: 'CRITICAL',
        message: `Device ${device.deviceId} is offline (no sync received within configured timeout)`,
      });
    } else if (device.connectionStatus !== 'OFFLINE') {
      await Device.updateOne(
        { _id: device._id },
        { $set: { connectionStatus: 'OFFLINE' } }
      );
    }
  }

  device.connectionStatus = 'OFFLINE';
  return true;
}

module.exports = {
  getOfflineThresholdMs,
  computeWaterClarity,
  isDeviceOffline,
  markDeviceOnline,
  syncDeviceConnectionState,
};
