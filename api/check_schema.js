const {Pool}=require('pg');
(async()=>{
  const p=new Pool({host:process.env.POSTGRES_HOST||'localhost',port:process.env.POSTGRES_PORT||55432,user:process.env.POSTGRES_USER||'admin',password:process.env.POSTGRES_PASS||'secret',database:process.env.POSTGRES_DB||'taskqueue'});
  try{
    const res=await p.query(`SELECT to_regclass('public.fl_rounds') AS exists`);
    console.log('fl_rounds existence:',res.rows[0].exists);
    const res2=await p.query(`SELECT to_regclass('public.fl_selection_results') AS exists`);
    console.log('fl_selection_results existence:',res2.rows[0].exists);
  }finally{await p.end();}
})();

