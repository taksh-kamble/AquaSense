const { APP_TIMEZONE, ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function validateTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch (_err) {
    throw new AppError(
      400,
      `Invalid timezone: ${timeZone}`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }
}

function getZonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: parts.weekday,
  };
}

function zonedDateTimeToUtcMs(year, month, day, hour, minute, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const zonedAtGuess = getZonedParts(new Date(utcGuess), timeZone);
  const asUtcAtGuess = Date.UTC(
    zonedAtGuess.year,
    zonedAtGuess.month - 1,
    zonedAtGuess.day,
    zonedAtGuess.hour,
    zonedAtGuess.minute,
    zonedAtGuess.second,
    0
  );
  const offsetMs = asUtcAtGuess - utcGuess;
  return utcGuess - offsetMs;
}

function calculateNextFeeding(
  schedules,
  referenceDate = new Date(),
  timeZone = APP_TIMEZONE
) {
  const validTz = validateTimeZone(timeZone);
  const enabledSchedules = (schedules || []).filter(
    (s) =>
      s &&
      s.enabled === true &&
      typeof s.time === 'string' &&
      Array.isArray(s.daysOfWeek) &&
      s.daysOfWeek.length > 0
  );

  if (enabledSchedules.length === 0) {
    return null;
  }

  const nowMs = referenceDate.getTime();
  const nowParts = getZonedParts(referenceDate, validTz);

  let bestTargetMs = null;
  let bestSchedule = null;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const candidateUtcDay = new Date(
      Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + dayOffset)
    );
    const y = candidateUtcDay.getUTCFullYear();
    const m = candidateUtcDay.getUTCMonth() + 1;
    const d = candidateUtcDay.getUTCDate();
    const weekday = WEEKDAYS[candidateUtcDay.getUTCDay()];

    for (const schedule of enabledSchedules) {
      if (!schedule.daysOfWeek.includes(weekday)) {
        continue;
      }

      const [hourStr, minuteStr] = schedule.time.split(':');
      const hour = Number(hourStr);
      const minute = Number(minuteStr);
      if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
        continue;
      }

      const targetMs = zonedDateTimeToUtcMs(y, m, d, hour, minute, validTz);
      if (targetMs > nowMs && (bestTargetMs === null || targetMs < bestTargetMs)) {
        bestTargetMs = targetMs;
        bestSchedule = schedule;
      }
    }
  }

  if (bestTargetMs === null || !bestSchedule) {
    return null;
  }

  const countdownMs = Math.max(0, bestTargetMs - nowMs);
  return {
    scheduleId: bestSchedule._id || bestSchedule.scheduleId || null,
    label: bestSchedule.label,
    time: bestSchedule.time,
    portionSize: bestSchedule.portionSize,
    rotations: bestSchedule.rotations,
    scheduledFor: new Date(bestTargetMs).toISOString(),
    countdownMs,
    countdownSeconds: Math.ceil(countdownMs / 1000),
    timeZone: validTz,
  };
}

module.exports = {
  calculateNextFeeding,
};
