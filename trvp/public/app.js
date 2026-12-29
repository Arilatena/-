const $ = selector => document.querySelector(selector);
const state = { page: 'orders', schema: null, rows: [], search: '', status: 'all', generation: 0, editor: null };
const pages = {
  orders: ['Заказы','Создание и редактирование заказов, назначение курьеров и контроль доставки.','Новый заказ'],
  bouquets: ['Букеты','Каталог стандартных букетов, цены и остатки.','Добавить букет'],
  clients: ['Клиенты','Контактные данные покупателей салона.','Добавить клиента'],
  couriers: ['Курьеры','Сотрудники, осуществляющие доставку заказов.','Добавить курьера'],
  reports: ['Отчёты','Продажи букетов и итоги за выбранный месяц.'],
  queries: ['Запросы','Выборки по условиям курсовой работы по базам данных.']
};
const listTitles = {orders:'Журнал заказов',bouquets:'Каталог букетов',clients:'Список клиентов',couriers:'Сотрудники доставки'};
const statusLabels = { new:'Новый', in_delivery:'В доставке', delivered:'Доставлен', cancelled:'Отменён', preparing:'В сборке', ready:'Готов' };
const labels = {
  order_id:'Номер', client_id:'ID клиента', courier_id:'ID курьера', bouquet_id:'ID букета', code:'Шифр', name:'Название',
  client_name:'Клиент', courier_name:'Курьер', order_date:'Дата оформления', delivery_date:'Дата доставки', status:'Статус',
  items_count:'Букетов', total_amount:'Сумма', is_custom:'Тип', quantity:'Количество', order_count:'Заказов',
  total_sales:'Стоимость, ₽', total_quantity:'Букетов', custom_orders_count:'Нестандартных заказов', custom_total:'Стоимость нестандартных, ₽',
  report_id:'ID отчёта', created_at:'Дата создания', month:'Месяц', year:'Год', bouquet_count:'Видов букетов', delivered_count:'Доставлено',
  last_name:'Фамилия', first_name:'Имя', patronymic:'Отчество', phone:'Телефон', address:'Адрес', birth_date:'Дата рождения', hire_date:'Дата приёма', fire_date:'Дата увольнения'
};
const currency = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2});
const money = value => currency.format(Number(value)||0);
const formatDate = value => typeof value === 'string' ? value.replace('T',' ').replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3.$2.$1').replace(/:00$/, '') : value;
const fullName = row => [row.last_name,row.first_name,row.patronymic].filter(Boolean).join(' ');
let toastTimer;
function notify(message,error=false) {
  const toast = $('#toast'); toast.textContent = message; toast.hidden = false; toast.className = 'toast' + (error?' error':'');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>toast.hidden=true,4500);
}
function el(tag, attrs={}, ...children) {
  const node=document.createElement(tag);
  for (const [k,v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2),v);
    else if (k === 'text') node.textContent=v;
    else if (k in node) node[k]=v;
    else node.setAttribute(k,v);
  }
  for (const child of children.flat()) if (child!=null) node.append(child instanceof Node?child:document.createTextNode(String(child)));
  return node;
}
function btn(text, kind='secondary', action) { return el('button',{type:'button',class:'button '+kind,onclick:action},text); }
function setContent(...nodes) { $('#page-content').replaceChildren(...nodes); }
function errorBox(message) { return el('div',{class:'error-box',role:'alert'},message); }
async function api(path, options={}) {
  const response=await fetch('/api'+path,{...options,headers:{'Content-Type':'application/json',...options.headers}});
  if (!response.ok) {
    const data=await response.json().catch(()=>({}));
    throw new Error(data.error||'Ошибка HTTP '+response.status);
  }
  return response.status===204?null:response.json();
}
function metric(label,value) { return el('div',{class:'metric'},el('span',{},label),el('strong',{},value)); }
function metrics(items=[]) { $('#metrics').replaceChildren(...items); }
function status(value) { return el('span',{class:'badge '+(Object.hasOwn(statusLabels,value)?value:'')},statusLabels[value]||value||'Не задан'); }
function format(key,value) {
  if (value===null||value===undefined||value==='') return '—';
  if (key==='status') return status(value);
  if (key==='is_custom') return Number(value)===1||value===true?'Нестандартный':'Стандартный';
  if (['price','custom_price','unit_price','total_amount','total_sales','custom_total'].includes(key)) return money(value);
  if (/date|_at$/.test(key)) return formatDate(value);
  return String(value);
}
function table(rows,columns,actions=null) {
  const t=el('table');
  t.append(el('thead',{},el('tr',{},columns.map(c=>el('th',{scope:'col'},c.label)),actions?el('th',{scope:'col'},'Действия'):null)));
  const body=el('tbody');
  rows.forEach(row=>body.append(el('tr',{},columns.map(c=>el('td',{},format(c.name,row[c.name]))),actions?el('td',{},actions(row)):null)));
  t.append(body); return el('div',{class:'table-wrap'},t);
}
function noRows(message='Нет записей') { return el('p',{class:'empty'},message); }
function ordinaryFields(page) { return state.schema[page].fields; }
function columnsFor(page) {
  if (page==='orders') return ['order_id','client_name','courier_name','order_date','delivery_date','status','is_custom','total_amount'].map(name=>({name,label:labels[name]}));
  return ordinaryFields(page).filter(f=>!['user_id','updated_at'].includes(f.name)).map(f=>({name:f.name,label:f.label}));
}
function updateMetrics(page,rows) {
  if(page==='orders') metrics([metric('Всего заказов',rows.length),metric('Новые',rows.filter(r=>r.status==='new').length),metric('В доставке',rows.filter(r=>r.status==='in_delivery').length),metric('Доставлены',rows.filter(r=>r.status==='delivered').length)]);
  else if(page==='bouquets') metrics([metric('Позиций в каталоге',rows.length),metric('Букетов в наличии',rows.reduce((s,r)=>s+Number(r.stock_quantity||0),0)),metric('Нет в наличии',rows.filter(r=>Number(r.stock_quantity)===0).length)]);
  else metrics([metric(page==='clients'?'Всего клиентов':'Всего курьеров',rows.length)]);
}
function filterRows() {
  const query=state.search.toLocaleLowerCase('ru').trim();
  return state.rows.filter(r=>(state.status==='all'||r.status===state.status)&&(!query||Object.values(r).some(v=>String(v??'').toLocaleLowerCase('ru').includes(query))));
}
function renderList() {
  const page=state.page, spec=state.schema[page];
  const search=el('input',{class:'search',type:'search',placeholder:'Поиск по записям…',ariaLabel:'Поиск',value:state.search,oninput:e=>{state.search=e.target.value;renderRows();}});
  const toolbar=el('div',{class:'toolbar'},search);
  if(page==='orders') {
    const statusField=spec.fields.find(f=>f.name==='status');
    const choices=statusField.choices.length?statusField.choices:['new','in_delivery','delivered'];
    const filter=el('select',{ariaLabel:'Фильтр по статусу',onchange:e=>{state.status=e.target.value;renderRows();}},
      el('option',{value:'all'},'Все статусы'),choices.map(v=>el('option',{value:v},statusLabels[v]||v)));
    filter.value=state.status;toolbar.append(filter);
  }
  const list=el('div',{id:'list'});
  const header=el('div',{class:'list-header'},el('h2',{},listTitles[page]));
  setContent(header,toolbar,list);
  $('#create-record').disabled=false;
  updateMetrics(page,state.rows);renderRows();
}
function renderRows() {
  const page=state.page, target=$('#list');
  if(!target) return;
  const rows=filterRows();
  const key=state.schema[page].key;
  const actions=row=>el('div',{class:'actions'},btn('Изменить','secondary small',()=>openEditor(row[key])),btn('Удалить','danger small',()=>removeRecord(row[key])));
  target.replaceChildren(rows.length?table(rows,columnsFor(page),actions):noRows(state.search||state.status!=='all'?'По заданным условиям ничего не найдено':'Записей пока нет'),
    el('div',{class:'table-footer'},'Показано '+rows.length+' из '+state.rows.length+' записей'));
}
async function removeRecord(id) {
  const page=state.page;
  if(!confirm(page==='orders'?'Удалить заказ №'+id+'? Остатки стандартных букетов будут восстановлены.':'Удалить запись №'+id+'?'))return;
  try {await api('/'+page+'/'+id,{method:'DELETE'});notify('Запись удалена');await loadPage(page);}
  catch(error){notify(error.message,true);}
}
function fieldInput(container,field,value) {
  const wrap=el('div',{class:'field'+(field.input==='textarea'?' wide':'')});
  const inputId='field-'+field.name;
  let input;
  if(field.input==='select') {
    input=el('select',{id:inputId,name:field.name,required:field.required},el('option',{value:''},'Выберите…'),field.choices.map(v=>el('option',{value:v},statusLabels[v]||v)));
  } else if(field.input==='textarea') {
    input=el('textarea',{id:inputId,name:field.name,required:field.required,rows:3});
  } else {
    input=el('input',{id:inputId,name:field.name,type:field.input,required:field.required});
    if(field.input==='number') {input.min=0;input.step=/int/.test(field.type)?'1':'0.01';}
    if(field.maxLength) input.maxLength=field.maxLength;
  }
  if(value!==null&&value!==undefined)input.value=field.input==='datetime-local'?String(value).replace(' ','T').slice(0,16):value;
  else if(field.hasDefault&&field.defaultValue!==null&&field.input==='number'&&!Number.isNaN(Number(field.defaultValue)))input.value=field.defaultValue;
  wrap.append(el('label',{htmlFor:inputId},field.label+(field.required?' *':'')),input);
  container.append(wrap);return input;
}
function selectField(container,name,label,rows,value,render,required=true) {
  const wrap=el('div',{class:'field'});
  const input=el('select',{id:'field-'+name,name,required},el('option',{value:''},required?'Выберите…':'Не назначен'),rows.map(row=>el('option',{value:row.value},render(row))));
  input.value=value??'';
  wrap.append(el('label',{htmlFor:input.id},label+(required?' *':'')),input);container.append(wrap);return input;
}
function currentDate() {
  const d=new Date();const local=new Date(d.getTime()-d.getTimezoneOffset()*60000);return local.toISOString().slice(0,16);
}
async function openEditor(recordId=null) {
  const page=state.page; const editing=recordId!==null;
  try {
    let record=editing?await api('/'+page+'/'+recordId):{};
    if(state.page!==page)return;
    const body=$('#editor-body');body.replaceChildren();
    $('#editor-error').hidden=true;
    $('#editor-title').textContent=editing?'Редактирование записи №'+recordId:pages[page][2];
    $('#editor-subtitle').textContent=page==='orders'?'Укажите покупателя, доставку и состав заказа.':'Поля со звёздочкой обязательны.';
    $('#editor-save').textContent=editing?'Сохранить изменения':'Создать';
    if(page==='orders') {
      const [clients,couriers,bouquets]=await Promise.all([api('/clients'),api('/couriers'),api('/bouquets')]);
      if(state.page!==page)return;
      buildOrder(body,record,clients,couriers,bouquets);
    } else ordinaryFields(page).filter(f=>!f.readOnly).forEach(f=>fieldInput(body,f,record[f.name]));
    state.editor={page,recordId};$('#editor').showModal();
  } catch(error){notify(error.message,true);}
}
function buildOrder(body,record,clients,couriers,bouquets) {
  const fields=state.schema.orders.fields;
  const find=name=>fields.find(f=>f.name===name);
  selectField(body,'client_id','Клиент',clients.map(r=>({...r,value:r.client_id})),record.client_id,r=>fullName(r)+' · #'+r.client_id);
  const courierSelect=selectField(body,'courier_id','Курьер',couriers.map(r=>({...r,value:r.courier_id})),record.courier_id,r=>fullName(r)+' · #'+r.courier_id,!find('courier_id').nullable);
  fieldInput(body,{...find('order_date'),required:true},record.order_date??currentDate());
  const deliveryInput=fieldInput(body,{...find('delivery_date'),required:!find('delivery_date').nullable},record.delivery_date);
  let courierGeneration=0;
  async function filterCouriers(){
    const generation=++courierGeneration;
    const previouslySelected=courierSelect.value;
    const params=new URLSearchParams();
    if(deliveryInput.value)params.set('delivery_date',deliveryInput.value);
    if(record.order_id)params.set('order_id',record.order_id);
    try {
      const available=await api('/couriers/available?'+params);
      if(generation!==courierGeneration)return;
      courierSelect.replaceChildren(el('option',{value:''},courierSelect.required?'Выберите…':'Не назначен'),...available.map(r=>el('option',{value:r.courier_id},r.courier_name+' · #'+r.courier_id)));
      if(previouslySelected && available.some(r=>String(r.courier_id)===previouslySelected))courierSelect.value=previouslySelected;
      else if(previouslySelected)notify('Выбранный курьер недоступен на это время',true);
    }catch(error){notify(error.message,true);}
  }
  deliveryInput.addEventListener('change',filterCouriers);
  if(deliveryInput.value)filterCouriers();
  const statuses=find('status').choices.length?find('status').choices:['new','in_delivery','delivered'];
  selectField(body,'status','Статус',statuses.map(v=>({value:v})),record.status??'new',r=>statusLabels[r.value]||r.value);
  const type=selectField(body,'is_custom','Тип заказа',[{value:'0',label:'Стандартный'},{value:'1',label:'Нестандартный'}],Number(record.is_custom||0),r=>r.label);
  const priceInput=fieldInput(body,{...find('custom_price'),required:false},record.custom_price??0);
  const lines=el('div',{class:'order-lines'},el('header',{},el('h3',{},'Состав заказа'),btn('Добавить позицию','secondary small',()=>addLine())));
  const itemsContainer=el('div',{id:'order-items',class:'order-lines',style:'border:0;padding:0'});
  const total=el('div',{class:'total-line wide'},'Итого',el('span',{id:'order-total'},money(0)));
  lines.append(itemsContainer);body.append(lines,total);
  const existing=new Map();
  for(const item of record.items||[]) {
    const value=existing.get(Number(item.bouquet_id));
    if(value)value.quantity+=Number(item.quantity);
    else existing.set(Number(item.bouquet_id),{...item,quantity:Number(item.quantity)});
  }
  function lineInfo() {
    return [...itemsContainer.querySelectorAll('.line-item')].map(line=>({id:Number(line.querySelector('select').value),quantity:Number(line.querySelector('input').value),span:line.querySelector('.line-price')}));
  }
  function recalc() {
    if(type.value==='1') {$('#order-total').textContent=money(priceInput.value);return;}
    let sum=0;
    for(const line of lineInfo()) {
      const bouquet=bouquets.find(b=>Number(b.bouquet_id)===line.id);
      const price=existing.get(line.id)?.unit_price??bouquet?.price??0;
      const subtotal=Number(price)*line.quantity;
      line.span.textContent=money(subtotal);sum+=subtotal;
    }
    $('#order-total').textContent=money(sum);
  }
  function addLine(item={}) {
    const select=el('select',{ariaLabel:'Букет',required:true,onchange:recalc},el('option',{value:''},'Выберите букет'),bouquets.map(b=>el('option',{value:b.bouquet_id},b.name+' · '+(Number(b.stock_quantity)+(existing.get(Number(b.bouquet_id))?.quantity||0))+' шт.')));
    select.value=item.bouquet_id??'';
    const quantity=el('input',{type:'number',min:1,max:1000000,step:1,value:item.quantity??1,required:true,ariaLabel:'Количество',oninput:recalc});
    const line=el('div',{class:'line-item'},select,quantity,el('span',{class:'line-price'}),el('button',{type:'button',class:'icon-button',ariaLabel:'Удалить позицию',onclick:()=>{line.remove();recalc();}},'×'));
    itemsContainer.append(line);recalc();
  }
  function changeType() {
    const custom=type.value==='1';
    lines.hidden=custom;priceInput.parentElement.hidden=!custom;priceInput.disabled=!custom;
    priceInput.required=custom;priceInput.min=custom?'0.01':'0';
    itemsContainer.querySelectorAll('input,select').forEach(node=>node.disabled=custom);
    recalc();
  }
  type.addEventListener('change',changeType);priceInput.addEventListener('input',recalc);
  if(existing.size) [...existing.values()].forEach(addLine);
  else if(type.value==='0')addLine();
  changeType();
}
$('#editor-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!state.editor)return;
  const {page,recordId}=state.editor;
  const entries=new FormData(e.target);
  const body=Object.fromEntries(entries);
  if(page==='orders') {
    body.is_custom=body.is_custom==='1';
    body.items=body.is_custom?[]:[...$('#order-items').querySelectorAll('.line-item')].map(line=>({bouquet_id:line.querySelector('select').value,quantity:line.querySelector('input').value}));
  }
  $('#editor-save').disabled=true;$('#editor-error').hidden=true;
  try{
    await api('/'+page+(recordId===null?'':'/'+recordId),{method:recordId===null?'POST':'PUT',body:JSON.stringify(body)});
    $('#editor').close();notify(recordId===null?'Запись создана':'Изменения сохранены');await loadPage(page);
  }catch(error){$('#editor-error').textContent=error.message;$('#editor-error').hidden=false;}
  finally{$('#editor-save').disabled=false;}
});
$('#editor-close').addEventListener('click',()=>$('#editor').close());
$('#editor-cancel').addEventListener('click',()=>$('#editor').close());

function control(name,label,type,value,extra={}) {
  return el('div',{class:'field'},el('label',{htmlFor:'query-'+name},label),el('input',{id:'query-'+name,name,type,value,required:true,...extra}));
}
function dynamicTable(rows) {
  if(!rows.length)return noRows('Данные за указанный период отсутствуют');
  const cols=Object.keys(rows[0]).map(name=>({name,label:labels[name]||name}));
  return table(rows,cols);
}
function reportScreen() {
  metrics();
  const result=el('div',{id:'report-result'},noRows('Выберите месяц и сформируйте отчёт'));
  const form=el('form',{class:'report-controls'},control('year','Год','number',new Date().getFullYear(),{min:1900,max:9998}),control('month','Месяц','number',new Date().getMonth()+1,{min:1,max:12}),el('button',{class:'button primary',type:'submit'},'Показать отчёт'));
  const params=()=>Object.fromEntries(new FormData(form));
  form.append(btn('Сохранить в БД','secondary',async()=>{
    try{if(!form.reportValidity())return;await api('/reports',{method:'POST',body:JSON.stringify(params())});notify('Процедура создания отчёта выполнена');await showStored();}
    catch(error){notify(error.message,true);}
  }),btn('Сохранённые','secondary',showStored));
  async function showStored(){
    if(!form.reportValidity())return;
    try{const rows=await api('/reports/saved?'+new URLSearchParams(params()));result.replaceChildren(el('div',{class:'report-block'},el('h2',{},'Сохранённые отчёты'),dynamicTable(rows)));}
    catch(error){result.replaceChildren(errorBox(error.message));}
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    try{
      const data=await api('/reports?'+new URLSearchParams(params()));
      result.replaceChildren(el('div',{class:'report-block'},el('h2',{},'Итоги месяца'),
        el('div',{class:'report-summary'},metric('Заказов',data.summary.order_count),metric('Общая стоимость',money(data.summary.total_sales)),metric('Нестандартных заказов',data.summary.custom_orders_count)),
        el('h2',{},'Стандартные букеты'),dynamicTable(data.items)));
    }catch(error){result.replaceChildren(errorBox(error.message));}
  });
  setContent(form,result);
}
async function queryScreen() {
  metrics();
  const queries=await api('/queries');
  if(state.page!=='queries')return;
  const current=new Date();
  const config={year:['Год','number',2020,{min:1900,max:9998}],month:['Месяц','number',3,{min:1,max:12}],from:['Начало','date','2013-03-01'],to:['Окончание','date','2013-07-31'],prefix:['Префикс','text','812'],surname:['Фамилия','text','']};
  const form=el('form',{class:'report-controls'});
  const select=el('select',{id:'query-kind',name:'kind'},queries.map(q=>el('option',{value:q.id},q.title)));
  const choose=el('div',{class:'field query-select'},el('label',{htmlFor:'query-kind'},'Запрос'),select);
  const run=el('button',{type:'submit',class:'button primary'},'Выполнить');
  function inputs(){
    const query=queries.find(q=>q.id===select.value);
    form.replaceChildren(choose,...query.columns.map(key=>control(key,...config[key])),run);
  }
  select.addEventListener('change',inputs);inputs();
  const result=el('div',{},noRows('Выберите запрос и задайте параметры'));
  form.addEventListener('submit',async e=>{
    e.preventDefault();const values=Object.fromEntries(new FormData(form));const kind=values.kind;delete values.kind;
    try{
      const rows=await api('/queries/'+kind+'?'+new URLSearchParams(values));
      result.replaceChildren(dynamicTable(rows),el('div',{class:'table-footer'},'Получено записей: '+rows.length));
    }catch(error){result.replaceChildren(errorBox(error.message));}
  });
  setContent(form,result);
}
async function loadPage(page) {
  const generation=++state.generation;
  if(state.page!==page){state.search='';state.status='all';}
  state.page=page;
  document.querySelectorAll('.nav-button').forEach(button=>{
    const active=button.dataset.page===page;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  const create=$('#create-record');
  create.hidden=!pages[page][2];
  create.disabled=true;
  create.textContent=pages[page][2]?'＋ '+pages[page][2]:'';
  $('#page-title').textContent=pages[page][0];$('#page-subtitle').textContent=pages[page][1];
  setContent(noRows('Загрузка…'));metrics();
  try{
    state.schema=await api('/schema');
    if(generation!==state.generation)return;
    $('#connection-dot').className='dot ok';$('#connection-label').textContent='MySQL подключена';
    if(page==='reports'){reportScreen();return;}
    if(page==='queries'){await queryScreen();return;}
    const rows=await api('/'+page);
    if(generation!==state.generation)return;
    state.rows=rows;renderList();
  }catch(error){
    if(generation!==state.generation)return;
    $('#connection-dot').className='dot error';$('#connection-label').textContent='Ошибка подключения';
    setContent(errorBox(error.message+' Проверьте конфигурацию подключения и нажмите «Обновить».'));
  }
}
function pageFromHash() {
  const page=location.hash.slice(1);
  return Object.hasOwn(pages,page)?page:'orders';
}
document.querySelectorAll('[data-page]').forEach(button=>button.addEventListener('click',()=>{
  const page=button.dataset.page;
  if(location.hash==='#'+page)loadPage(page);
  else location.hash=page;
}));
window.addEventListener('hashchange',()=>loadPage(pageFromHash()));
$('#refresh').addEventListener('click',()=>loadPage(state.page));
$('#create-record').addEventListener('click',()=>openEditor());
loadPage(pageFromHash());
