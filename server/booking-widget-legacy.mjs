export function createLegacyReader({client,seats={}}){
  const localDate=instant=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Barnaul',year:'numeric',month:'2-digit',day:'2-digit'}).format(instant);
  const localTime=instant=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Barnaul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(instant);
  return async(from,till)=>{
    const begin=new Date(Date.parse(from+'T00:00:00Z')-86400000).toISOString().replace('.000Z','Z'),end=new Date(Date.parse(till+'T23:59:59Z')).toISOString().replace('.000Z','Z');
    const query=new URLSearchParams({reserved_on_from:begin,reserved_on_to:end,location_uuid:'5d98d808-2686-4a6b-8e60-13056f281b22'});
    const rows=await client.list('/bookings?'+query);
    return rows.filter(row=>!row.is_canceled&&!['CANCELED','cancelled','canceled'].includes(row.status?.code)).map(row=>{
      const start=new Date(row.start_time),finish=new Date(row.end_time),quantity=Number(seats[row.uuid]||10);
      if(!Number.isFinite(start.getTime())||!Number.isFinite(finish.getTime())||finish<=start||!Number.isInteger(quantity)||quantity<1||quantity>10)throw new Error('Invalid legacy booking');
      return {sourceId:row.uuid,date:localDate(start),start:localTime(start),duration:(finish-start)/60000,quantity};
    }).filter(row=>row.date>=from&&row.date<=till);
  };
}
