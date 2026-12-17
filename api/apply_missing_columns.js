const {Pool}=require('pg');
(async()=>{
  const pool=new Pool({host:process.env.POSTGRES_HOST||'localhost',port:process.env.POSTGRES_PORT||55432,user:process.env.POSTGRES_USER||'admin',password:process.env.POSTGRES_PASS||'secret',database:process.env.POSTGRES_DB||'taskqueue'});
  const sql=`
-- Add missing columns to fl_clients for backend compatibility
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS cpu_cores NUMERIC DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS ram_gb NUMERIC DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS network_latency_ms NUMERIC DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS bandwidth_mbps NUMERIC;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS dataset_size NUMERIC DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS data_quality NUMERIC DEFAULT 1.0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS total_rounds INT DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS successful_rounds INT DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS consecutive_failures INT DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS cooldown_rounds_left INT DEFAULT 0;
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS source TEXT;
`;
  try{
    await pool.query(sql);
    console.log('Missing columns added (if they were absent).');
  }catch(e){
    console.error('Error adding columns:',e);
    process.exit(1);
  }finally{await pool.end();}
})();

