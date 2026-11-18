const {Pool}=require('pg');
(async()=>{
  const pool=new Pool({host:process.env.POSTGRES_HOST||'localhost',port:process.env.POSTGRES_PORT||55432,user:process.env.POSTGRES_USER||'admin',password:process.env.POSTGRES_PASS||'secret',database:process.env.POSTGRES_DB||'taskqueue'});
  try{
    const res=await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'fl_%' ORDER BY tablename`);
    console.log('FL tables in DB:',res.rows.map(r=>r.tablename));
    const desc=res=>pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='${res}' ORDER BY ordinal_position`);
    for(const t of res.rows.map(r=>r.tablename)){
      const cols=await pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='${t}' ORDER BY ordinal_position`);
      console.log(`\nTable ${t}:`);
      cols.rows.forEach(c=>console.log(`  ${c.column_name}   ${c.data_type}`));
    }
  }catch(e){console.error('Error',e);}
  finally{await pool.end();}
})();

