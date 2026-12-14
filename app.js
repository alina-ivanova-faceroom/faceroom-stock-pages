"use strict";
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 2});
const money = new Intl.NumberFormat("ru-RU", {style:"currency",currency:"RUB",minimumFractionDigits:0,maximumFractionDigits:2});
const dateFmt = new Intl.DateTimeFormat("ru-RU", {timeZone:"Europe/Moscow",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
const fullDateFmt = new Intl.DateTimeFormat("ru-RU", {timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
function reportFreshness(report, now=Date.now()) {
  const snapshot=Date.parse(report.updatedAt), completed=Date.parse(report.completedAt||report.updatedAt);
  if (!Number.isFinite(snapshot)||!Number.isFinite(completed)) return {stale:true,reason:"unknown",snapshot,completed};
  if (snapshot>now+300000||completed>now+300000) return {stale:true,reason:"clock",snapshot,completed};
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(now));
  const part=type=>parts.find(p=>p.type===type).value;
  const day=`${part("year")}-${part("month")}-${part("day")}`;
  const migrated=day>="2026-12-15";
  const due=Date.parse(day+(migrated?"T05:37:00+03:00":"T06:00:00+03:00")), deadline=Date.parse(day+(migrated?"T08:13:00+03:00":"T08:00:00+03:00"));
  return {stale:!report.demo&&(now-snapshot>26*3600000||(now>=deadline&&snapshot<due)),reason:"old",snapshot,completed};
}
function renderFreshness() {
  if (!data) return;
  const status=reportFreshness(data), banner=$("stale-banner");
  const stamp=value=>Number.isFinite(value)?fullDateFmt.format(new Date(value))+" МСК":"дата неизвестна";
  $("updated").textContent="Расчёт завершён: "+stamp(status.completed)+" · сбор начат: "+stamp(status.snapshot);
  banner.hidden=!status.stale;
  banner.textContent=status.reason==="unknown"?"Не удалось определить дату данных. Проверьте обновление отчёта.":status.reason==="clock"?"Дата данных находится в будущем. Проверьте часы устройства и дату отчёта.":"Данные на этой странице устарели. Последнее завершение расчёта: "+stamp(status.completed)+". Обновите страницу; если дата не изменилась, проверьте GitHub Actions.";
}
const bytes = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let data = null, tab = "orders", page = 0, sortKey = "order", descending = true;
let turnoverKeys = new Set();
let visibleRows = [], activeFields = [];
let costView="detail", metricValues=[];
let abcView="ranking", abcMetric="revenue", abcPeriod="90d";
const qtyFmt=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3});
const size = 100;
const configs = {
  orders:{title:"Заказы",sub:"Всё, что нужно заказать к следующему периоду.",table:"Потребность в закупке",note:"Заказ = расход за 14 завершённых дней − остаток, с округлением вверх до упаковки. Сумма заказа — оценка по текущим закупочным ценам. Отрицательный остаток принимается за ноль и требует проверки учёта.",fields:[["branch","Филиал"],["kind","Склад"],["title","Товар"],["article","Артикул"],["demand","Расход, уп / ед."],["stock","Остаток, уп / ед."],["order","К заказу, уп / ед."],["unitCost","Цена за уп, ₽"],["orderCost","Сумма заказа, ₽"],["days","Дней запаса"],["flag","Проверить"]]},
  stock:{title:"Остатки",sub:"Товары и расходники по каждому филиалу сети.",table:"Остатки по филиалам",note:"Все значения приведены к упаковкам. Товары и расходники показаны отдельно; отрицательные остатки сохранены для проверки учёта."},
  turnover:{title:"Оборачиваемость",sub:"Скорость расхода, запас в днях и позиции без движения.",table:"Движение товаров",note:"Расчёт по 45 завершённым дням для товаров и расходников. Охват ограничен выбранными категориями брендов. ∞ означает отсутствие положительного расхода.",fields:[["branch","Филиал"],["kind","Склад"],["title","Товар"],["article","Артикул"],["stock","Остаток, уп"],["consumption","Расход, уп"],["perDay","Уп/день"],["days","Дней запаса"],["turns","Оборот/год"],["flag","Проверить"]]},
  cost:{title:"Стоимость склада",sub:"Остатки в деньгах — по месяцам, категориям, брендам и филиалам.",table:"Стоимость остатков",note:"Исторические остатки оцениваются по текущим закупочным ценам. Текущий месяц — промежуточный результат на дату обновления. Comfort Zone и Eclado учитываются только на складе расходников.",fields:[["branch","Филиал"],["kind","Склад"],["brand","Бренд"],["category","Категория"],["month","Месяц"],["cost","Стоимость, ₽"]]},
  abc:{title:"ABC-анализ товаров",sub:"Какие товары дают основную выручку и объём продаж — по сети и выбранным студиям.",table:"Рейтинг товаров",note:"Группы пересчитываются по выбранным студиям и категориям: A — первые 80%, B — следующие 15%, C — оставшиеся 5% положительного показателя. Товар, пересекающий границу, остаётся в предыдущей группе; равные значения получают одну группу. Возвраты вычитаются. Нулевые и отрицательные значения — «Вне ABC», вне расчёта долей. Поиск и фильтр групп не меняют классификацию."}
};
class MultiFilter {
  constructor(id, label) {
    this.root=$(id);this.label=label;this.values=[];this.selected=new Set();
    this.summary=this.root.querySelector("summary");
    this.caption=document.createElement("span");this.caption.className="multi-caption";this.summary.replaceChildren(this.caption);
    const panel=document.createElement("div");panel.className="multi-panel";
    const tools=document.createElement("div");tools.className="multi-tools";
    for(const [text,all] of [["Выбрать все",true],["Очистить",false]]){
      const button=document.createElement("button");button.type="button";button.textContent=text;
      button.onclick=()=>{this.selected=new Set(all?this.values:[]);this.sync();this.changed();};tools.append(button);
    }
    this.search=document.createElement("input");this.search.type="search";this.search.placeholder="Поиск в списке…";
    this.search.setAttribute("aria-label","Поиск: "+label.toLocaleLowerCase("ru"));
    this.search.oninput=()=>{const query=this.search.value.trim().toLocaleLowerCase("ru");for(const item of this.list.children)item.hidden=!item.textContent.toLocaleLowerCase("ru").includes(query);};
    this.list=document.createElement("div");this.list.className="multi-options";
    this.list.setAttribute("role","group");this.list.setAttribute("aria-label",label);
    panel.append(tools,this.search,this.list);this.root.append(panel);
    this.root.addEventListener("toggle",()=>{if(this.root.open)for(const filter of Object.values(filters))if(filter!==this)filter.root.open=false;});
  }
  setOptions(values, selected) {
    const old=this.selected,all=old.size===this.values.length;
    this.values=[...new Set(values)];
    this.selected=new Set(selected!==undefined?selected:all?this.values:this.values.filter(value=>old.has(value)));
    if(selected===undefined&&!all&&old.size&&!this.selected.size)this.selected=new Set(this.values);
    this.search.value="";this.search.hidden=this.values.length<7;this.list.replaceChildren();
    for(const value of this.values){
      const item=document.createElement("label");item.className="multi-option";
      const input=document.createElement("input");input.type="checkbox";input.value=value;
      input.onchange=()=>{if(input.checked)this.selected.add(value);else this.selected.delete(value);this.sync();this.changed();};
      const text=document.createElement("span");text.textContent=value||"Без категории";
      item.append(input,text);this.list.append(item);
    }
    this.sync();
  }
  sync() {
    for(const input of this.list.querySelectorAll("input"))input.checked=this.selected.has(input.value);
    const count=this.selected.size;
    this.caption.textContent=this.label+": "+(!count?"ничего не выбрано":count===this.values.length?"все":count===1?([...this.selected][0]||"Без категории"):`выбрано ${count}`);
    this.summary.title=[...this.selected].map(value=>value||"Без категории").join(", ");
  }
  includes(value) {return this.selected.has(value??"");}
  changed() {page=0;render();}
}
const filters={branch:new MultiFilter("branch","Филиалы"),kind:new MultiFilter("kind","Склады"),category:new MultiFilter("category","Категории"),month:new MultiFilter("month","Месяцы"),sign:new MultiFilter("sign","Остатки"),abcClass:new MultiFilter("abc-class","Группы ABC")};
function closeFilters(){for(const filter of Object.values(filters))filter.root.open=false;}
document.addEventListener("click",event=>{if(!event.target.closest(".multi-filter"))closeFilters();});
document.addEventListener("keydown",event=>{if(event.key==="Escape"){const active=Object.values(filters).find(filter=>filter.root.open);closeFilters();if(active)active.summary.focus();}});
function hasTurnover(row) {return !!row&&turnoverKeys.has(JSON.stringify([row.branchId,row.goodId,row.kind]));}
function isNegative(row){return row.isNegative===true||row.stock<0;}
function quantityKey(key){return ["demand","stock","order","consumption","perDay","total"].includes(key)||/^b\d+$/.test(key);}
function numberText(value, key, row) {
  if(tab==="abc"){
    if(/^m\d{4}-\d{2}$/.test(key))return (abcMetric==="revenue"?money.format(value||0):qtyFmt.format(value||0))+" · "+(row.monthGroups?.[key.slice(1)]||"Вне ABC");
    if(["share","cumulativeShare"].includes(key))return value==null?"—":fmt.format(value)+" %";
    if(key==="revenue")return money.format(value||0);
    if(key==="quantity"||key==="stock")return qtyFmt.format(value||0);
  }
  if(value===null||value===undefined)return key==="days"&&(tab==="turnover"||hasTurnover(row))?"∞":"—";
  if(typeof value==="number"&&row?.kind==="Расходники"&&quantityKey(key)){
    const native=row.nativeQuantities?row.nativeQuantities[key]:row[key+"Amount"];
    const suffix=key==="perDay"?"/день":"";
    return `${qtyFmt.format(value)} уп${suffix} / ${native===null||native===undefined||!row.serviceUnit?"—":qtyFmt.format(native)+" "+row.serviceUnit+suffix}`;
  }
  return typeof value==="number"?(["cost","orderCost","unitCost","delta"].includes(key)?money.format(value):key==="change"?fmt.format(value)+" %":fmt.format(value)):String(value);
}
function save(name, raw, type) {const url=URL.createObjectURL(new Blob([raw],{type}));const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function stockMatrix(rows) {
  const branches=data.branches.filter(b=>filters.branch.includes(b.name));
  const groups=new Map();
  for(const row of rows){
    const key=JSON.stringify([row.kind,row.article||row.title.toLocaleLowerCase("ru"),row.kind==="Расходники"?[row.serviceUnit,row.packSize]:null]);
    let group=groups.get(key);
    if(!group){group={kind:row.kind,category:row.category,title:row.title,article:row.article,total:0,serviceUnit:row.serviceUnit,nativeQuantities:{total:0}};for(const b of branches){group["b"+b.id]=0;group.nativeQuantities["b"+b.id]=0;}groups.set(key,group);}
    const column="b"+row.branchId;group[column]=(group[column]||0)+row.stock;group.total+=row.stock;
    for(const field of [column,"total"]){if(group.nativeQuantities[field]!==null)group.nativeQuantities[field]=row.stockAmount==null?null:(group.nativeQuantities[field]||0)+row.stockAmount;}
  }
  activeFields=[["kind","Склад"],["category","Категория"],["title","Товар"],["article","Артикул"],...branches.map(b=>["b"+b.id,b.name]),["total","Всего, уп"]];
  return [...groups.values()];
}
function reportRows(){return tab==="cost"&&costView==="dynamics"?(data.costOpening||[]):data[tab];}
function abcProductKey(row){
  const normalized=value=>String(value||"").trim().toLocaleLowerCase("ru");
  const identity=normalized(row.article)?["article",normalized(row.article)]:["title",normalized(row.category),normalized(row.title)];
  return JSON.stringify([...identity,normalized(row.unit),Number(row.packSize)||1]);
}
function classifyABC(source,metric){
  const rows=source.map(row=>({...row})).sort((a,b)=>(b[metric]||0)-(a[metric]||0)||String(a.title).localeCompare(String(b.title),"ru"));
  const total=rows.reduce((sum,row)=>sum+Math.max(0,row[metric]||0),0);
  let running=0,index=0;
  while(index<rows.length){
    const value=rows[index][metric]||0;
    let end=index+1;while(end<rows.length&&(rows[end][metric]||0)===value)end++;
    const group=value>0?(running/total<0.8-1e-12?"A":running/total<0.95-1e-12?"B":"C"):"Вне ABC";
    const next=running+Math.max(0,value)*(end-index);
    for(let i=index;i<end;i++)Object.assign(rows[i],{rank:value>0?index+1:null,abcGroup:group,share:value>0?Math.round(value/total*1e6)/1e4:null,cumulativeShare:value>0?Math.round(next/total*1e6)/1e4:null});
    running=next;index=end;
  }
  return rows;
}
function aggregateABC(rows){
  const groups=new Map();
  for(const row of rows){
    const key=abcProductKey(row);let group=groups.get(key);
    if(!group){group={key,title:row.title,article:row.article,category:row.category,unit:row.unit||"уп",packSize:Number(row.packSize)||1,quantity:0,revenue:0,stock:0};groups.set(key,group);}
    for(const field of ["quantity","revenue","stock"])group[field]+=Number(row[field])||0;
  }
  return [...groups.values()].map(row=>({...row,revenue:Math.round((row.revenue+Number.EPSILON)*100)/100,quantity:Math.round((row.quantity+Number.EPSILON)*1000)/1000,stock:Math.round((row.stock+Number.EPSILON)*1000)/1000}));
}
function abcRows(){
  const scope=(data.abc||[]).filter(row=>filters.branch.includes(row.branch)&&filters.category.includes(row.category));
  const rows=classifyABC(aggregateABC(scope.filter(row=>row.period===abcPeriod)),abcMetric);
  if(abcView==="dynamics"){
    const monthly=new Map((data.periods?.abc?.months||[]).map(month=>[month,new Map(classifyABC(aggregateABC(scope.filter(row=>row.period===month)),abcMetric).map(row=>[row.key,row]))]));
    for(const row of rows){row.monthGroups={};for(const[month,products]of monthly){const item=products.get(row.key);row["m"+month]=item?.[abcMetric]||0;row.monthGroups[month]=item?.abcGroup||"Вне ABC";}}
  }
  const search=$("search").value.trim().toLocaleLowerCase("ru");
  return rows.filter(row=>filters.abcClass.includes(row.abcGroup)&&(!search||[row.title,row.article,row.category].some(value=>String(value||"").toLocaleLowerCase("ru").includes(search))));
}
function abcFields(){
  const fields=[["rank","Место"],["abcGroup","Группа за период"],["title","Товар"],["article","Артикул"],["category","Категория"],["unit","Единица"],["packSize","Фасовка"]];
  if(abcView==="dynamics")return [...fields,...(data.periods?.abc?.months||[]).map(month=>["m"+month,month+" · "+(abcMetric==="revenue"?"₽":"уп")+" / ABC"])];
  return [...fields,["revenue","Выручка, ₽"],["quantity","Продано, уп"],["share","Доля, %"],["cumulativeShare","Накопленная доля, %"],["stock","Текущий остаток, уп"]];
}
function monthlyTotals(rows){
  if(!filters.branch.selected.size||!filters.kind.selected.size||!filters.category.selected.size)return [];
  return [...filters.month.selected].sort().map(month=>({month,date:month+"-01",cost:rows.filter(r=>r.month===month).reduce((s,r)=>s+r.cost,0)}));
}
function dynamicsRows(rows){
  const months=monthlyTotals(rows);
  return months.map((row,i)=>{const previous=months[i-1];return {...row,delta:previous?row.cost-previous.cost:null,change:previous&&previous.cost!==0?(row.cost-previous.cost)/previous.cost*100:null};});
}
function renderMetrics(rows){
  const sum=key=>rows.reduce((s,r)=>s+(r[key]||0),0),negatives=rows.filter(isNegative).length;
  const count=rows.length,branches=new Set(rows.map(r=>r.branchId)).size;
  const metric=(label,value,hint,display)=>({label,value,hint,display:display??fmt.format(value)});
  if(tab==="orders"){
    const missing=rows.filter(r=>r.order>0&&r.orderCost==null).length;
    const priced=rows.filter(r=>r.order>0&&r.orderCost!=null).length;
    metricValues=[metric("Сумма заказа",sum("orderCost"),missing?`Неполная оценка: ${missing} поз. без закупочной цены`:"По текущим закупочным ценам",missing&&!priced?"—":(missing?"от ":"")+money.format(sum("orderCost"))),
      metric("К заказу",sum("order"),"Упаковок по выбранным условиям"),metric("Позиций к заказу",rows.filter(r=>r.order>0).length,`Филиалов: ${branches}`),metric("Отрицательные остатки",negatives,"Позиций требуют проверки учёта")];
  }else if(tab==="stock"){
    const missing=rows.filter(r=>r.stock>0&&r.stockValue==null).length;
    const priced=rows.filter(r=>r.stock>0&&r.stockValue!=null).length;
    metricValues=[metric("Стоимость остатка",sum("stockValue"),missing?`Неполная оценка: ${missing} поз. без цены`:"Закупочные цены · положительный остаток",missing&&!priced?"—":(missing?"от ":"")+money.format(sum("stockValue"))),
      metric("Остаток, уп",sum("stock"),"С учётом отрицательных значений"),metric("Отрицательные остатки",negatives,`Из ${count} позиций по филиалам`),metric("Филиалов с остатками",branches,"По установленным фильтрам")];
  }else if(tab==="turnover"){
    metricValues=[metric("Расход за 45 дней",sum("consumption"),"Упаковок по выбранным условиям"),metric("Остаток, уп",sum("stock"),"Текущий остаток выбранных позиций"),
      metric("Без расхода",rows.filter(r=>r.stock>0&&r.consumption<=0).length,"Позиций с положительным остатком"),metric("Отрицательные остатки",negatives,`Из ${count} позиций по филиалам`)];
  }else if(tab==="abc"){
    metricValues=[metric("Выручка от продаж",sum("revenue"),"Продажи минус возвраты · по строкам выборки",money.format(sum("revenue"))),metric("Продано, уп",sum("quantity"),"Продажи минус возвраты",qtyFmt.format(sum("quantity"))),metric("Товаров группы A",rows.filter(r=>r.abcGroup==="A").length,"После фильтра студий и категорий"),metric("Вне ABC",rows.filter(r=>r.abcGroup==="Вне ABC").length,"Нет положительного значения выбранного показателя")];
  }else{
    const totals=monthlyTotals(rows),first=totals[0],last=totals[totals.length-1];
    const date=month=>costView==="dynamics"?"01."+month.slice(5)+"."+month.slice(0,4):month;
    metricValues=[metric("Стоимость · "+(last?date(last.month):"нет месяцев"),last?.cost||0,costView==="dynamics"?"Итого на начало последнего выбранного месяца":"На конец месяца · текущий месяц на дату среза",money.format(last?.cost||0)),
      metric("Первый месяц · "+(first?date(first.month):"—"),first?.cost||0,"Итого по выбранным филиалам и категориям",money.format(first?.cost||0)),
      metric("Изменение за выборку",first&&last?last.cost-first.cost:0,"Последний выбранный месяц минус первый",money.format(first&&last?last.cost-first.cost:0)),metric("Месяцев в выборке",totals.length,"Стоимость разных месяцев не суммируется")];
  }
  const fragment=document.createDocumentFragment();
  for(const item of metricValues){const card=document.createElement("article"),label=document.createElement("span"),value=document.createElement("strong"),hint=document.createElement("small");if(item.label==="Отрицательные остатки"&&item.value>0)card.className="metric-warning";label.textContent=item.label;value.textContent=item.display;hint.textContent=item.hint;card.append(label,value,hint);fragment.append(card);}
  $("metrics").replaceChildren(fragment);
}
function renderChart(rows){
  const root=$("cost-chart");root.replaceChildren();root.hidden=tab!=="cost"||costView!=="dynamics"||!rows.length;
  if(root.hidden)return;
  const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
  const width=Math.max(600,rows.length*78),height=250,pad=55,max=Math.max(1,...rows.map(r=>r.cost));
  svg.setAttribute("viewBox",`0 0 ${width} ${height}`);svg.setAttribute("role","img");svg.setAttribute("aria-label","Стоимость склада на начало выбранных месяцев, в рублях");
  const element=(name,attributes,text)=>{const el=document.createElementNS(ns,name);for(const [key,value] of Object.entries(attributes))el.setAttribute(key,value);if(text!==undefined)el.textContent=text;svg.append(el);return el;};
  for(let i=0;i<=3;i++){const y=height-pad-i*(height-pad*2)/3;element("line",{x1:pad,y1:y,x2:width-20,y2:y,class:"chart-grid"});element("text",{x:pad-8,y:y+4,"text-anchor":"end",class:"chart-label"},fmt.format(Math.round(max*i/3/1000))+" тыс.");}
  const points=rows.map((row,i)=>({x:rows.length===1?width/2:pad+i*(width-pad-20)/(rows.length-1),y:height-pad-row.cost/max*(height-pad*2),row}));
  element("polyline",{points:points.map(p=>p.x+","+p.y).join(" "),class:"chart-line"});
  for(const p of points){const circle=element("circle",{cx:p.x,cy:p.y,r:4,class:"chart-point",tabindex:0});const title=document.createElementNS(ns,"title");title.textContent=p.row.date+": "+money.format(p.row.cost);circle.append(title);element("text",{x:p.x,y:height-25,"text-anchor":"middle",class:"chart-label"},p.row.month.slice(5)+"."+p.row.month.slice(2,4));}
  root.append(svg);
}
function render(){
  if(!data)return;
  const cfg=configs[tab];
  const search=$("search").value.trim().toLocaleLowerCase("ru");
  let rows=tab==="abc"?abcRows():reportRows().filter(row=>filters.branch.includes(row.branch)&&filters.kind.includes(row.kind)&&filters.category.includes(row.category)&&(tab==="cost"?filters.month.includes(row.month):filters.sign.includes(isNegative(row)?"Отрицательные":"Нулевые и положительные"))&&(!search||[row.title,row.article,row.brand,row.category].some(x=>String(x||"").toLocaleLowerCase("ru").includes(search))));
  renderMetrics(rows);
  if(tab==="abc")activeFields=abcFields();else if(tab==="stock")rows=stockMatrix(rows);else if(tab==="cost"&&costView==="dynamics"){rows=dynamicsRows(rows);activeFields=[["date","На начало месяца"],["cost","Итого, ₽"],["delta","Изменение, ₽"],["change","Изменение, %"]];}else activeFields=cfg.fields;
  renderChart(rows);
  rows.sort((a,b)=>{let av=a[sortKey],bv=b[sortKey];if(sortKey==="days"){av=av??Infinity;bv=bv??Infinity;}let cmp=typeof av==="number"&&typeof bv==="number"?(av===bv?0:av>bv?1:-1):String(av??"").localeCompare(String(bv??""),"ru",{numeric:true});return descending?-cmp:cmp;});
  visibleRows=rows;
  page=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1));
  const head=document.createElement("tr");
  for(const [key,label]of activeFields){const th=document.createElement("th");th.scope="col";if(sortKey===key)th.setAttribute("aria-sort",descending?"descending":"ascending");const button=document.createElement("button");button.textContent=label+(sortKey===key?(descending?" ↓":" ↑"):"");button.onclick=()=>{descending=sortKey===key?!descending:false;sortKey=key;page=0;render();};th.append(button);head.append(th);}
  $("thead").replaceChildren(head);
  const body=document.createDocumentFragment();
  for(const row of rows.slice(page*size,(page+1)*size)){const tr=document.createElement("tr");for(const[key]of activeFields){const td=document.createElement("td");td.textContent=numberText(row[key],key,row);if(key==="title")td.classList.add("product");if(typeof row[key]==="number")td.classList.add("number");if(key==="order")td.classList.add("order");if(key==="flag"&&row[key])td.classList.add("warning");if(typeof row[key]==="number"&&row[key]<0)td.classList.add("negative");if(tab==="abc"&&(key==="abcGroup"||/^m\d{4}-\d{2}$/.test(key))){const group=key==="abcGroup"?row.abcGroup:row.monthGroups[key.slice(1)];td.classList.add("abc-cell","abc-group-"+(["A","B","C"].includes(group)?group.toLowerCase():"none"));}tr.append(td);}body.append(tr);}
  if(!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=activeFields.length;td.className="empty";td.textContent="Нет позиций по выбранным условиям";tr.append(td);body.append(tr);}
  $("tbody").replaceChildren(body);
  $("row-count").textContent=rows.length?`${page*size+1}–${Math.min((page+1)*size,rows.length)} из ${fmt.format(rows.length)} позиций`:"0 позиций";
  $("page-number").textContent=`${page+1} / ${Math.max(1,Math.ceil(rows.length/size))}`;
  $("prev").disabled=page===0;$("next").disabled=(page+1)*size>=rows.length;
  const periods=tab==="orders"?data.periods.orders:tab==="turnover"?data.periods.turnover:null;
  $("period").textContent=tab==="abc"?abcPeriodText():periods?`Расход за ${periods[0]} — ${periods[1]} · расходники: уп / единицы YCLIENTS`:tab==="cost"?(costView==="dynamics"?"Итого на 00:00 первого числа месяца · изменение к предыдущему выбранному месяцу · текущие закупочные цены":"На конец месяца · текущий месяц на дату среза · текущие закупочные цены"):"В колонках — филиалы · расходники: уп / единицы YCLIENTS";
}
function abcPeriodText(){
  const periods=data.periods?.abc||{},dates=abcPeriod==="90d"?periods.recent:abcPeriod==="ytd"?periods.ytd:null;
  const range=abcPeriod==="ytd"&&!dates?.length?"с начала года · завершённых дней пока нет":dates?.length?dates.join(" — "):abcPeriod;
  const metric=abcMetric==="revenue"?"выручка":"количество упаковок";
  return `Группы за ${range} · показатель: ${metric} · продажи минус возвраты · сегодняшние продажи не включены`+(abcView==="dynamics"?". Каждый месяц — отдельный расчёт ABC; фильтр групп относится к выбранному периоду.":". Доли — от всех товаров выбранных студий и категорий; текущий остаток — на дату среза.");
}
function changeTab(name){
  if(!Object.hasOwn(configs,name)||(name==="abc"&&!Array.isArray(data?.abc)))return;
  tab=name;page=0;sortKey=tab==="orders"?"order":tab==="cost"?"cost":tab==="turnover"?"days":"title";descending=tab!=="stock";
  if(tab==="abc"){sortKey=abcMetric;descending=true;}
  if(tab==="cost"&&costView==="dynamics"){sortKey="date";descending=false;}
  for(const button of $("tabs").querySelectorAll("button")){if(button.dataset.tab===tab)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");}
  const cfg=configs[tab];$("report-title").textContent=cfg.title;$("report-description").textContent=cfg.sub;$("table-title").textContent=cfg.table;$("report-note").textContent=cfg.note;
  closeFilters();$("month").hidden=tab!=="cost";$("sign").hidden=tab==="cost"||tab==="abc";$("kind").hidden=tab==="abc";$("cost-views").hidden=tab!=="cost";$("abc-controls").hidden=tab!=="abc";$("abc-class").hidden=tab!=="abc";
  $("search").placeholder=tab==="cost"?"Найти бренд или категорию…":"Найти товар или артикул…";
  filters.category.setOptions((tab==="cost"?[...data.cost,...(data.costOpening||[])]:data[tab]).map(r=>r.category||"").sort());
  if(tab==="cost")updateCostView();
  if(tab==="abc")updateABCView();
  render();
}
function updateABCView(){
  for(const button of $("abc-views").querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.view===abcView));
  $("table-title").textContent=abcView==="dynamics"?"Помесячная динамика · показатель и группа ABC":"Рейтинг товаров";
  $("report-note").textContent=configs.abc.note+(abcView==="dynamics"?" В динамике показаны все месяцы с января; текущий месяц — по последний завершённый день. Группы в каждой колонке рассчитаны отдельно.":"");
}
function changeABCView(view){abcView=view;page=0;updateABCView();render();}
function updateCostView(){
  for(const button of $("cost-views").querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.view===costView));
  $("table-title").textContent=costView==="dynamics"?"Динамика стоимости · итого на начало месяца":configs.cost.table;
  $("report-note").textContent=costView==="dynamics"?"Каждая точка — стоимость остатка на начало месяца по выбранным фильтрам. Изменение рассчитано между соседними выбранными месяцами. Оценка по текущим закупочным ценам; отрицательные остатки не увеличивают стоимость.":configs.cost.note;
}
function changeCostView(view){costView=view;page=0;sortKey=view==="dynamics"?"date":"cost";descending=view!=="dynamics";if(view==="dynamics")filters.month.setOptions(filters.month.values,filters.month.values);updateCostView();render();}
function renderCalculationInfo(report){
  if(!data||!Object.hasOwn(configs,report))return;
  const guide=data.calculationGuide,root=$("calculation-body");root.replaceChildren();
  for(const button of $("calculation-tabs").querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.guide===report));
  const period=report==="orders"?data.periods.orders:report==="turnover"?data.periods.turnover:null;
  $("calculation-meta").textContent="Правила выгрузки от "+dateFmt.format(new Date(data.updatedAt))+" МСК"+(period?" · расход: "+period.join(" — "):"");
  if(!guide?.reports?.[report]){root.textContent="Описание для этой выгрузки пока недоступно. Обновите страницу после следующего расчёта.";return;}
  const title=document.createElement("h3");title.className="method-report-title";title.textContent=guide.reports[report].title;root.append(title);
  function appendSections(parent,sections){
    for(const item of sections){
      const section=document.createElement("section"),heading=document.createElement("h4");heading.textContent=item.title;section.append(heading);
      for(const text of item.paragraphs){const paragraph=document.createElement("p");paragraph.textContent=text;section.append(paragraph);}
      if(item.items.length){const list=document.createElement("ul");for(const text of item.items){const entry=document.createElement("li");entry.textContent=text;list.append(entry);}section.append(list);}
      parent.append(section);
    }
  }
  appendSections(root,guide.reports[report].sections);
  const common=document.createElement("details"),summary=document.createElement("summary"),content=document.createElement("div");
  common.className="method-common";summary.textContent="Общие правила: филиалы, исключения, единицы и качество данных";
  appendSections(content,guide.common);common.append(summary,content);root.append(common);
}
function openCalculationInfo(){if(!data)return;closeFilters();renderCalculationInfo(tab);const dialog=$("calculation-info");if(!dialog.open)dialog.showModal();document.body.classList.add("method-open");}
$("calculation-button").onclick=openCalculationInfo;
$("calculation-close").onclick=()=>$("calculation-info").close();
$("calculation-tabs").addEventListener("click",event=>{const target=event.target.closest("button[data-guide]");if(target)renderCalculationInfo(target.dataset.guide);});
$("calculation-info").addEventListener("click",event=>{if(event.target===$("calculation-info"))$("calculation-info").close();});
$("calculation-info").addEventListener("close",()=>document.body.classList.remove("method-open"));
function openDashboard(payload){
  if(payload.schemaVersion!==1||!["orders","stock","turnover","cost"].every(key=>Array.isArray(payload[key])))throw new Error("Неподдерживаемый формат отчётов");
  data=payload;
  turnoverKeys=new Set(data.turnover.map(row=>JSON.stringify([row.branchId,row.goodId,row.kind])));
  document.title=data.title;$("login").hidden=true;$("dashboard").hidden=false;$("password").value="";
  filters.branch.setOptions(data.branches.map(b=>b.name),data.branches.map(b=>b.name));
  filters.kind.setOptions(["Расходники","Товары"],["Расходники","Товары"]);
  filters.sign.setOptions(["Отрицательные","Нулевые и положительные"],["Отрицательные","Нулевые и положительные"]);
  filters.abcClass.setOptions(["A","B","C","Вне ABC"],["A","B","C","Вне ABC"]);
  filters.category.setOptions(data.orders.map(r=>r.category||""),[...new Set(data.orders.map(r=>r.category||""))]);
  const months=[...(data.months||new Set(data.cost.map(r=>r.month)))].sort().reverse();filters.month.setOptions(months,months.slice(0,1));
  $("demo-banner").hidden=!data.demo;renderFreshness();
  $("order-count").textContent=data.orders.length;costView="detail";$("search").value="";
  abcView="ranking";abcMetric="revenue";abcPeriod=data.periods?.abc?.default||"90d";$("abc-metric").value=abcMetric;
  const abcAvailable=Array.isArray(data.abc);for(const button of document.querySelectorAll('[data-tab="abc"],[data-guide="abc"]'))button.hidden=!abcAvailable;
  const abcOptions=[["90d","Последние 90 завершённых дней"],["ytd",data.periods?.abc?.ytd?.length?"С начала года":"С начала года · завершённых дней пока нет"],...(data.periods?.abc?.months||[]).slice().reverse().map(month=>[month,month])];
  $("abc-period").replaceChildren(...abcOptions.map(([value,label])=>{const option=document.createElement("option");option.value=value;option.textContent=label;return option;}));$("abc-period").value=abcPeriod;
  const unknown=(data.quality||[]).reduce((s,r)=>s+(r.unknownGoodsTransactions||0),0);
  const unlinked=(data.quality||[]).reduce((s,r)=>s+(r.unlinkedTransactions||0),0);
  const notes=[];
  if(unknown)notes.push(`Операций с товарами вне текущего справочника: ${fmt.format(unknown)}.`);
  if(unlinked)notes.push(`Исторических операций без привязки к товару или складу: ${fmt.format(unlinked)}.`);
  if(notes.length)notes.push("Эти операции не включены в расчёт. Для точной сверки истории проверьте их привязки в YCLIENTS.");
  $("quality-note").hidden=!notes.length;$("quality-note").textContent=notes.join(" ");
  changeTab("orders");
}
$("login-form").addEventListener("submit",async event=>{
  event.preventDefault();$("login-error").textContent="";$("enter").disabled=true;$("enter").textContent="Открываем отчёты…";
  try{
    if(!globalThis.crypto?.subtle)throw new Error("Для входа откройте страницу по HTTPS или через localhost.");
    const response=await fetch("data.enc.json",{cache:"no-store"});if(!response.ok)throw new Error("Файл отчётов пока недоступен. Проверьте первый запуск обновления.");
    const blob=await response.json();if(blob.version!==1||blob.iterations!==600000)throw new Error("Неподдерживаемый формат файла отчётов.");
    const material=await crypto.subtle.importKey("raw",new TextEncoder().encode($("password").value),"PBKDF2",false,["deriveKey"]);
    const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:bytes(blob.salt),iterations:blob.iterations,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["decrypt"]);
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes(blob.iv),additionalData:new TextEncoder().encode("faceroom-stock:v1")},key,bytes(blob.ciphertext));
    openDashboard(JSON.parse(new TextDecoder().decode(plain)));
  }catch(error){$("login-error").textContent=error.name==="OperationError"?"Пароль не подошёл или файл отчётов повреждён.":error.message||"Не удалось открыть отчёты.";}
  finally{$("enter").disabled=false;$("enter").textContent="Открыть отчёты ↗";}
});
$("reveal").onclick=()=>{const show=$("password").type==="password";$("password").type=show?"text":"password";$("reveal").textContent=show?"Скрыть":"Показать";$("reveal").setAttribute("aria-label",show?"Скрыть пароль":"Показать пароль");};
$("tabs").addEventListener("click",event=>{const target=event.target.closest("button[data-tab]");if(target)changeTab(target.dataset.tab);});
$("cost-views").addEventListener("click",event=>{const target=event.target.closest("button[data-view]");if(target)changeCostView(target.dataset.view);});
$("abc-views").addEventListener("click",event=>{const target=event.target.closest("button[data-view]");if(target)changeABCView(target.dataset.view);});
$("abc-metric").onchange=()=>{abcMetric=$("abc-metric").value;sortKey=abcMetric;descending=true;page=0;render();};
$("abc-period").onchange=()=>{abcPeriod=$("abc-period").value;page=0;render();};
$("search").addEventListener("input",()=>{page=0;render();});
$("prev").onclick=()=>{page--;render();};$("next").onclick=()=>{page++;render();};
$("download-excel").onclick=()=>save("FaceRoom-склад-"+data.updatedAt.slice(0,10)+".xlsx",bytes(data.excel),"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
$("download-csv").onclick=()=>{const escape=value=>{let text=String(value??"");if(typeof value!=="number"&&/^[\s]*[=+@\-\t\r]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};const lines=[activeFields.map(([,label])=>escape(label)).join(";"),...visibleRows.map(row=>activeFields.map(([key])=>escape((tab==="abc"&&/^m\d{4}-\d{2}$/.test(key))||(row.kind==="Расходники"&&quantityKey(key))?numberText(row[key],key,row):row[key]===null?(key==="days"&&(tab==="turnover"||hasTurnover(row))?"∞":""):row[key])).join(";"))];save("FaceRoom-"+tab+(tab==="cost"&&costView==="dynamics"?"-dynamics":tab==="abc"?"-"+abcMetric+"-"+abcPeriod+"-"+abcView:"")+".csv","\uFEFF"+lines.join("\r\n"),"text/csv;charset=utf-8");};
$("logout").onclick=()=>{if($("calculation-info").open)$("calculation-info").close();document.body.classList.remove("method-open");data=null;turnoverKeys.clear();visibleRows=[];metricValues=[];activeFields=[];closeFilters();for(const filter of Object.values(filters))filter.setOptions([],[]);for(const id of ["tbody","thead","metrics","cost-chart","calculation-body","calculation-meta"])$(id).replaceChildren();$("dashboard").hidden=true;$("login").hidden=false;$("password").value="";$("password").type="password";$("reveal").textContent="Показать";$("login-error").textContent="";$("password").focus();};

setInterval(()=>{if(data)renderFreshness();},60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&data)renderFreshness();});
