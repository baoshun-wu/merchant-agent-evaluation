export const versions = {
  searchKnowledge:1,searchProducts:1,getProductDetail:1,compareProducts:1,
  checkStock:1,getCustomizationRules:1,calculateCustomPrice:2
};
export function breaker(threshold=3,cooldown=15000,now=Date.now){
  const states=new Map<string,{fail:number;until:number;testing:boolean}>();
  return async function run<T>(key:string,work:()=>Promise<T>,ms=10000){
    const s=states.get(key)??{fail:0,until:0,testing:false};
    if(s.until>now()||s.testing)throw Error("circuit open");
    s.testing=s.until>0;
    states.set(key,s);
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const result=await Promise.race([work(),new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Error("tool timeout")),ms)
      })]);
      s.fail=s.until=0;
      return result;
    }catch(e){
      if(/timeout|timed out|fetch failed|catalog 5|ECONN|超时/i.test(String(e))&&++s.fail>=threshold)s.until=now()+cooldown;
      throw e;
    }finally{clearTimeout(timer);s.testing=false}
  }
}
export const guardTool=breaker();
