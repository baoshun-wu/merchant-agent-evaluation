// Only replay evidence seen in the current turn. No synthetic policy values.
export function correctFact(answer:string,content:string) {
 const max=content.match(/最多\s*(\d+)\s*个字符/);
 const stated=answer.match(/最多\s*(\d+)\s*个字符/);
 if(max&&stated&&max[1]!==stated[1])return "刻字最多 "+max[1]+" 个字符。";
 if(/(?:其余|其他)地区(?:默认|全部|全国|均)*包邮/.test(answer)&&/新疆.*西藏.*内蒙古.*补运费/.test(content))
   return content;
 return null;
}
