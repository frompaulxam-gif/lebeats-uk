const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const weekdays = {Mon:'MON',Tue:'TUE',Wed:'WED',Thu:'THU',Fri:'FRI',Sat:'SAT',Sun:'SUN'};

export function collectionSlots(periods, prepMinutes, now = Date.now()) {
  const interval = 15 * 60_000;
  const first = Math.ceil((now + prepMinutes * 60_000) / interval) * interval;
  const slots = [];
  for (let stamp = first; stamp <= now + 48 * 3600_000; stamp += interval) {
    const {weekday,hour,minute} = Object.fromEntries(clock.formatToParts(stamp).map(p => [p.type,p.value]));
    const time = hour + ':' + minute;
    // A grill cannot start the prep during the hours before it opens.
    const prepStart = new Date(stamp - prepMinutes * 60_000);
    const prep = Object.fromEntries(clock.formatToParts(prepStart).map(p => [p.type,p.value]));
    if (prep.weekday !== weekday) continue;
    if (periods.some(p => p.day_of_week === weekdays[weekday] && p.start_local_time.slice(0,5) <= prep.hour + ':' + prep.minute &&
        time < p.end_local_time.slice(0,5))) slots.push(new Date(stamp).toISOString());
  }
  return slots;
}
