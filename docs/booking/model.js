'use strict';
(() => {
  const minutes = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? Number(value.slice(0,2))*60+Number(value.slice(3)) : NaN;
  const clock = value => String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
  function starts({intervals, duration, step=15, notBefore=0}) {
    if (!Number.isInteger(duration) || duration <= 0 || !Number.isInteger(step) || step <= 0) return [];
    const values=new Set();
    for (const [begin,end] of intervals || []) {
      const from=minutes(begin),until=end==='24:00'?1440:minutes(end);
      if (!Number.isFinite(from)||!Number.isFinite(until))continue;
      for(let time=Math.ceil(Math.max(from,notBefore)/step)*step;time+duration<=until;time+=step)values.add(clock(time));
    }
    return [...values].sort();
  }
  // Event sweep: a booking reserves its actual seat quantity over its whole interval.
  // Use only with a complete provider occupancy feed, never with busy-only intervals.
  function remaining({start,duration,bookings,capacity=10,resourceIds}) {
    const from=minutes(start),until=from+duration;
    if(!Number.isFinite(from)||!Number.isInteger(duration)||duration<1||!Number.isInteger(capacity)||capacity<1)return null;
    const events=[],occupiedResources=new Set();let unassigned=0;
    for(const row of bookings || []) {
      const begin=minutes(row.start),end=begin+Number(row.duration),quantity=Number(row.quantity);
      if(!Number.isFinite(begin)||!Number.isFinite(end)||end<=begin||!Number.isInteger(quantity)||quantity<1)return null;
      if(begin<until && end>from){
        if(resourceIds){
          if(row.itemId){if(!resourceIds.includes(row.itemId)||quantity!==1)return null;occupiedResources.add(row.itemId);}
          else unassigned+=quantity;
        }
        events.push([Math.max(from,begin),quantity],[Math.min(until,end),-quantity]);
      }
    }
    if(resourceIds)return Math.max(0,capacity-occupiedResources.size-unassigned);
    events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    let occupied=0,maximum=0;
    for(const [,delta] of events){occupied+=delta;maximum=Math.max(maximum,occupied);}
    return Math.max(0,capacity-maximum);
  }
  function hourGroups(slots){
    const groups=new Map();
    for(const slot of slots||[]){
      if(!Number.isFinite(minutes(slot.start))||Number(slot.start.slice(3))%15)continue;
      const hour=slot.start.slice(0,2);
      if(!groups.has(hour))groups.set(hour,{hour,slots:[],available:0,maxRemaining:0});
      const group=groups.get(hour);group.slots.push(slot);
      group.maxRemaining=Math.max(group.maxRemaining,slot.remaining||0);
      if(slot.canBook)group.available++;
    }
    return [...groups.values()].sort((a,b)=>a.hour.localeCompare(b.hour));
  }
  const api=Object.freeze({minutes,clock,starts,remaining,hourGroups});
  if(typeof module!=='undefined' && module.exports)module.exports=api;
  if(typeof window!=='undefined')window.ZGWidgetModel=api;
})();
