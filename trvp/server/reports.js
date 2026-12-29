import { pool } from './db.js';
import { getSchema, ident } from './schema.js';
import { orderTotal, fullName } from './orders.js';
import { HttpError, number, date } from './validation.js';

export function period(query) {
  const year = number(query.year, 'Год', { integer: true, min: 1900, max: 9998 });
  const month = number(query.month, 'Месяц', { integer: true, min: 1, max: 12 });
  const start = year + '-' + String(month).padStart(2,'0') + '-01';
  const end = (month === 12 ? year + 1 : year) + '-' + String(month === 12 ? 1 : month + 1).padStart(2,'0') + '-01';
  return { year, month, start, end };
}

export async function report(query) {
  const { year, month, start, end } = period(query);
  const [items] = await pool.execute(`
    SELECT b.bouquet_id, b.code, b.name, SUM(oi.quantity) AS quantity,
      COUNT(DISTINCT o.order_id) AS order_count, SUM(oi.quantity * oi.unit_price) AS total_sales
    FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
    JOIN bouquets b ON b.bouquet_id = oi.bouquet_id
    WHERE o.order_date >= ? AND o.order_date < ? AND o.is_custom = 0
    GROUP BY b.bouquet_id, b.code, b.name ORDER BY quantity DESC, b.bouquet_id`, [start,end]);
  const [[summary]] = await pool.execute(`
    SELECT COUNT(*) AS order_count, COALESCE(SUM(${orderTotal}),0) AS total_sales,
      COALESCE(SUM(CASE WHEN o.is_custom=1 THEN 1 ELSE 0 END),0) AS custom_orders_count,
      COALESCE(SUM(CASE WHEN o.is_custom=1 THEN o.custom_price ELSE 0 END),0) AS custom_total
    FROM orders o WHERE o.order_date >= ? AND o.order_date < ?`, [start,end]);
  return { year, month, items, summary };
}

export async function savedReport(query) {
  const { year, month } = period(query);
  try {
    const [rows] = await pool.execute('SELECT report_id, year, month, total_sales, total_quantity, bouquet_count, custom_orders_count, created_at FROM monthly_reports WHERE year=? AND month=? ORDER BY created_at DESC', [year, month]);
    return rows;
  } catch (error) {
    if (['ER_NO_SUCH_TABLE','ER_BAD_FIELD_ERROR'].includes(error.code)) throw new HttpError(409, 'Структура monthly_reports отличается от запросов старого проекта. Для просмотра нужен итоговый SQL-дамп.');
    throw error;
  }
}

export async function generateReport(body) {
  const { year, month } = period(body);
  try {
    const [rows] = await pool.execute('CALL GenerateMonthlyReport(?, ?)', [year, month]);
    return { result: rows };
  } catch (error) {
    if (error.code === 'ER_SP_DOES_NOT_EXIST') throw new HttpError(409, 'В базе отсутствует процедура GenerateMonthlyReport. Используйте текущий отчёт или восстановите процедуру из курсовой.');
    throw error;
  }
}

export const queryList = [
  { id: 'clients-period', title: 'Клиенты, зарегистрированные за период', columns: ['from','to'] },
  { id: 'clients-recent', title: 'Клиенты за последние 5 дней', columns: [] },
  { id: 'phone-prefix', title: 'Клиенты по префиксу телефона', columns: ['prefix'] },
  { id: 'courier-count', title: 'Доставленные заказы по курьерам за месяц', columns: ['year','month'] },
  { id: 'minimum', title: 'Минимальная стоимость заказа за год', columns: ['year'] },
  { id: 'total', title: 'Общая стоимость заказов за год', columns: ['year'] },
  { id: 'bouquet-sales', title: 'Продажа букетов за месяц', columns: ['year','month'] },
  { id: 'client-months', title: 'Заказы клиента по месяцам', columns: ['surname','year'] },
  { id: 'youngest', title: 'Самый молодой курьер', columns: [] },
  { id: 'no-deliveries', title: 'Курьеры без доставленных заказов', columns: [] },
  { id: 'no-deliveries-month', title: 'Курьеры без доставок за месяц', columns: ['year','month'] },
  { id: 'top-client', title: 'Клиент с наибольшим количеством заказов за год', columns: ['year'] }
];

export async function runQuery(kind, query) {
  const schema = await getSchema();
  const clients = schema.clients.fields.map(f => 'c.' + ident(f.name)).join(', ');
  const couriers = schema.couriers.fields.map(f => 'r.' + ident(f.name)).join(', ');
  const courierName = fullName('r',schema.couriers);
  const fields = schema.clients.fields.map(f=>f.name);
  const registered = ['created_at','registration_date','date_added'].find(f=>fields.includes(f));
  const birth = ['birth_date','date_of_birth','birthday','birthdate'].find(f=>schema.couriers.fields.some(g=>g.name===f));
  let sql, params = [];
  if (['clients-period','clients-recent'].includes(kind)) {
    if (!registered) throw new HttpError(409,'В таблице clients не найдено поле даты регистрации');
    if (kind === 'clients-period') {
      const from = date(query.from,'Начало периода',true), to = date(query.to,'Конец периода',true);
      if (from > to) throw new HttpError(400,'Начало периода позже окончания');
      sql = 'SELECT ' + clients + ' FROM clients c WHERE c.' + ident(registered) + ' >= ? AND c.' + ident(registered) + ' < DATE_ADD(?, INTERVAL 1 DAY)';
      params = [from,to];
    } else sql = 'SELECT ' + clients + ' FROM clients c WHERE c.' + ident(registered) + ' >= NOW()-INTERVAL 5 DAY';
  } else if (kind === 'phone-prefix') {
    if (!/^\d{1,15}$/.test(String(query.prefix))) throw new HttpError(400,'Введите цифровой префикс');
    sql = 'SELECT ' + clients + ' FROM clients c WHERE c.phone LIKE ?';
    params = [query.prefix+'%'];
  } else if (kind === 'courier-count') {
    const { start,end } = period(query);
    sql = `SELECT r.courier_id,${courierName} AS courier_name,COUNT(o.order_id) AS delivered_count FROM couriers r
    LEFT JOIN orders o ON o.courier_id=r.courier_id AND o.status='delivered' AND o.delivery_date>=? AND o.delivery_date<? GROUP BY r.courier_id, courier_name`;
    params = [start,end];
  } else if (kind === 'minimum' || kind === 'total') {
    const year = number(query.year,'Год',{integer:true,min:1900,max:9998});
    sql = `SELECT ${kind==='minimum'?'MIN':'SUM'}(${orderTotal}) AS total_sales FROM orders o WHERE o.order_date>=? AND o.order_date<?`;
    params = [year+'-01-01',(year+1)+'-01-01'];
  } else if (kind === 'bouquet-sales') {
    return (await report(query)).items;
  } else if (kind === 'client-months') {
    const year = number(query.year,'Год',{integer:true,min:1900,max:9998});
    const surname = String(query.surname || '').trim();
    if (!surname) throw new HttpError(400,'Введите фамилию');
    sql = `SELECT MONTH(o.order_date) AS month,COUNT(*) AS order_count,SUM(${orderTotal}) AS total_sales FROM orders o JOIN clients c ON c.client_id=o.client_id WHERE c.last_name=? AND o.order_date>=? AND o.order_date<? GROUP BY MONTH(o.order_date) ORDER BY month`;
    params = [surname,year+'-01-01',(year+1)+'-01-01'];
  } else if (kind === 'youngest') {
    if (!birth) throw new HttpError(409,'В couriers не найдено поле даты рождения');
    sql = 'SELECT ' + couriers + ' FROM couriers r WHERE r.' + ident(birth) + '=(SELECT MAX(' + ident(birth) + ') FROM couriers)';
  } else if (kind === 'no-deliveries' || kind === 'no-deliveries-month') {
    let extra = '';
    if (kind === 'no-deliveries-month') { const {start,end}=period(query); extra=' AND o.delivery_date>=? AND o.delivery_date<?'; params=[start,end]; }
    sql = 'SELECT ' + couriers + ' FROM couriers r WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.courier_id=r.courier_id AND o.status=\'delivered\'' + extra + ')';
  } else if (kind === 'top-client') {
    const year = number(query.year,'Год',{integer:true,min:1900,max:9998});
    sql = `WITH counts AS (SELECT client_id,COUNT(*) AS order_count FROM orders WHERE order_date>=? AND order_date<? GROUP BY client_id) SELECT ${clients}, cnt.order_count FROM clients c JOIN counts cnt ON c.client_id=cnt.client_id WHERE cnt.order_count=(SELECT MAX(order_count) FROM counts)`;
    params = [year+'-01-01',(year+1)+'-01-01'];
  } else throw new HttpError(404,'Запрос не найден');
  const [rows] = await pool.execute(sql,params);
  return rows;
}
