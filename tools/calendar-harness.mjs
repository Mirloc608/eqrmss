import { dateFromDayNumber, dayNumberFromDate, formatDate, CAMPAIGN_START_DAY, DAYS_PER_YEAR } from "../module/calendar/eqrmss-calendar.js";
let pass=0, fail=0;
const eq=(a,b,msg)=>{ if(a===b){pass++} else {fail++; console.log("FAIL",msg,a,"!=",b)} };
eq(DAYS_PER_YEAR,1680,"year length");
eq(CAMPAIGN_START_DAY,561,"campaign start day");
let d=dateFromDayNumber(1);
eq(formatDate(d),"1 Deepice, Year of Xegony, Year 1 of the Compact","day 1");
d=dateFromDayNumber(561);
eq(formatDate(d),"1 Blossoming, Year of Xegony, Year 1 of the Compact","campaign start");
eq(d.season,"Growth","start season");
eq(d.dayName,"Feastday","start day name");
d=dateFromDayNumber(1680);
eq(d.month,"Deadening","last day month"); eq(d.dayOfMonth,140,"last day");
d=dateFromDayNumber(1681);
eq(d.year,2,"year 2"); eq(d.quatrain,"Year of Fennin Ro","quatrain 2");
eq(dateFromDayNumber(1680*4+1).quatrain,"Year of Xegony","quatrain wraps");
eq(dayNumberFromDate({year:1,monthIndex:4,dayOfMonth:1}),561,"inverse start");
for (const n of [1,35,70,140,561,1000,1680,5000,12345]) {
  const dd=dateFromDayNumber(n);
  eq(dayNumberFromDate(dd),n,`roundtrip ${n}`);
}
eq(dateFromDayNumber(35).moons[0].full,true,"Luclin full day 35");
eq(dateFromDayNumber(105).moons[0].full,true,"Luclin full day 105");
eq(dateFromDayNumber(61).holidays.includes("Frostfell"),true,"Frostfell");
eq(dateFromDayNumber(dayNumberFromDate({year:1,monthIndex:6,dayOfMonth:71})).holidays.includes("Dragon Tithe Day"),true,"Tithe Day");
console.log(`calendar harness: ${pass} pass, ${fail} fail`);
process.exit(fail?1:0);
