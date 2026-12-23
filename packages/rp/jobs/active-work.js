'use strict';
// Mutating callers hold the existing regal_characters row lock. Read only;
// installed migrations may differ between closed profiles.
const has=async(c,version)=>Boolean((await c.query('SELECT version FROM regal_migrations WHERE version=$1',[version])).rows[0]);
async function hasConstructionShift(c,id){
 return await has(c,55)&&Boolean((await c.query("SELECT 1 FROM regal_construction_shifts WHERE character_id=$1 AND state='active'",[id])).rows[0]);
}
async function hasCourierWork(c,id){
 if(await has(c,50)&&(await c.query("SELECT 1 FROM regal_delivery_shifts WHERE character_id=$1 AND state='active'",[id])).rows[0])return true;
 return await has(c,49)&&Boolean((await c.query("SELECT 1 FROM regal_courier_jobs WHERE character_id=$1 AND state='active' AND clock_timestamp()<started_at+max_seconds*interval '1 second' LIMIT 1",[id])).rows[0]);
}
module.exports={hasConstructionShift,hasCourierWork};
