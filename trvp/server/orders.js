import { pool, transaction } from './db.js';
import { getSchema, ident } from './schema.js';
import { HttpError, id, number, date, normalizeItems } from './validation.js';

export function fullName(alias, spec) {
  const fields = ['last_name','first_name','patronymic'].filter(name => spec.fields.some(field => field.name === name));
  return 'CONCAT_WS(\' \', ' + fields.map(name => alias + '.' + ident(name)).join(', ') + ')';
}

export const orderTotal = 'CASE WHEN o.is_custom = 1 THEN COALESCE(o.custom_price, 0) ELSE COALESCE((SELECT SUM(oi.quantity * oi.unit_price) FROM order_items oi WHERE oi.order_id = o.order_id), 0) END';

export async function listOrders() {
  const schema = await getSchema();
  const [rows] = await pool.query(`
    SELECT o.*, ${fullName('c', schema.clients)} AS client_name,
      ${fullName('r', schema.couriers)} AS courier_name, ${orderTotal} AS total_amount,
      COALESCE((SELECT SUM(oi.quantity) FROM order_items oi WHERE oi.order_id = o.order_id), 0) AS items_count
    FROM orders o
    JOIN clients c ON c.client_id = o.client_id
    LEFT JOIN couriers r ON r.courier_id = o.courier_id
    ORDER BY o.order_date DESC, o.order_id DESC`);
  return rows;
}

export async function getOrder(orderId) {
  const [rows] = await pool.execute('SELECT * FROM orders WHERE order_id = ?', [orderId]);
  if (!rows.length) throw new HttpError(404, 'Заказ не найден');
  const [items] = await pool.execute(`
    SELECT oi.order_item_id, oi.bouquet_id, b.name, oi.quantity, oi.unit_price
    FROM order_items oi JOIN bouquets b ON b.bouquet_id = oi.bouquet_id
    WHERE oi.order_id = ? ORDER BY oi.order_item_id`, [orderId]);
  return { ...rows[0], items };
}

function readOrder(body, schema) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Ожидается JSON-объект');
  const statusField = schema.orders.fields.find(f => f.name === 'status');
  const statuses = statusField.choices.length ? statusField.choices : ['new', 'in_delivery', 'delivered'];
  const status = body.status || 'new';
  if (!statuses.includes(status)) throw new HttpError(400, 'Неизвестный статус заказа');
  const custom = body.is_custom === true || body.is_custom === 1 || body.is_custom === '1';
  const client = id(body.client_id, 'Клиент');
  const courierField = schema.orders.fields.find(f => f.name === 'courier_id');
  const courier = body.courier_id === '' || body.courier_id == null ? null : id(body.courier_id, 'Курьер');
  if (courier === null && (!courierField.nullable || ['in_delivery','delivered'].includes(status))) throw new HttpError(400, 'Выберите курьера');
  const placedField = schema.orders.fields.find(f => f.name === 'order_date');
  const deliveryField = schema.orders.fields.find(f => f.name === 'delivery_date');
  const placed = date(body.order_date, 'Дата заказа', placedField.type === 'date');
  const delivery = body.delivery_date ? date(body.delivery_date, 'Дата доставки', deliveryField.type === 'date') : null;
  if (!delivery && (!deliveryField.nullable || ['in_delivery','delivered'].includes(status))) throw new HttpError(400, 'Укажите дату доставки');
  if (delivery && delivery < placed) throw new HttpError(400, 'Доставка не может быть раньше оформления заказа');
  const items = normalizeItems(body.items || []);
  if (!custom && !items.size) throw new HttpError(400, 'Добавьте хотя бы один букет');
  if (custom && items.size) throw new HttpError(400, 'Для нестандартного заказа не указываются стандартные букеты');
  const customPrice = custom ? number(body.custom_price, 'Цена нестандартного букета', { min: 0.01 }) : 0;
  return { client, courier, placed, delivery, status, custom, customPrice, items };
}

function workDates(schema) {
  const names = schema.couriers.fields.map(f=>f.name);
  return {
    hire: ['hire_date','employment_date','date_hired','hired_date','start_date','date_of_hire'].find(f=>names.includes(f)),
    fire: ['fire_date','dismissal_date','termination_date','fired_date','date_fired','end_date','date_of_dismissal'].find(f=>names.includes(f))
  };
}

function availabilityCondition(schema, delivery, orderId, courierId = null) {
  const { hire, fire } = workDates(schema);
  const filters = [], params = [];
  if(courierId !== null) { filters.push('r.courier_id=?'); params.push(courierId); }
  if(delivery) {
    if(hire){ filters.push('(r.'+ident(hire)+' IS NULL OR r.'+ident(hire)+'<=DATE(?))'); params.push(delivery); }
    if(fire){ filters.push('(r.'+ident(fire)+' IS NULL OR r.'+ident(fire)+'>=DATE(?))'); params.push(delivery); }
    filters.push("NOT EXISTS (SELECT 1 FROM orders o WHERE o.courier_id=r.courier_id AND o.delivery_date=? AND o.status<>'cancelled'"+(orderId?' AND o.order_id<>?':'')+')');
    params.push(delivery); if(orderId)params.push(orderId);
  }
  return { where: filters.length?' WHERE '+filters.join(' AND '):'', params };
}

export async function availableCouriers(query) {
  const schema=await getSchema();
  const field=schema.orders.fields.find(f=>f.name==='delivery_date');
  const delivery=query.delivery_date?date(query.delivery_date,'Дата доставки',field.type==='date'):null;
  const orderId=query.order_id?id(query.order_id,'Заказ'):null;
  const {where,params}=availabilityCondition(schema,delivery,orderId);
  const [rows]=await pool.execute('SELECT r.courier_id, '+fullName('r',schema.couriers)+' AS courier_name FROM couriers r'+where+' ORDER BY courier_name',params);
  return rows;
}

async function ensureReferences(connection, order, schema, orderId) {
  const [clients] = await connection.execute('SELECT client_id FROM clients WHERE client_id = ?', [order.client]);
  if (!clients.length) throw new HttpError(400, 'Клиент не найден');
  if (order.courier !== null) {
    const [couriers] = await connection.execute('SELECT courier_id FROM couriers WHERE courier_id = ? FOR UPDATE', [order.courier]);
    if (!couriers.length) throw new HttpError(400, 'Курьер не найден');
    if(order.delivery && order.status!=='cancelled') {
      const {where,params}=availabilityCondition(schema,order.delivery,orderId,order.courier);
      const [available]=await connection.execute('SELECT r.courier_id FROM couriers r'+where,params);
      if(!available.length)throw new HttpError(409,'Курьер занят в указанное время или не работает на дату доставки');
    }
  }
}

async function existingItems(connection, orderId) {
  if (!orderId) return [];
  const [rows] = await connection.execute('SELECT order_item_id, bouquet_id, quantity, unit_price FROM order_items WHERE order_id = ? FOR UPDATE', [orderId]);
  return rows;
}

async function adjustStock(connection, oldLines, newItems) {
  const old = new Map();
  for (const line of oldLines) {
    const key = Number(line.bouquet_id);
    old.set(key, (old.get(key) || 0) + Number(line.quantity));
  }
  const ids = [...new Set([...old.keys(), ...newItems.keys()])].sort((a,b) => a-b);
  const prices = new Map();
  for (const key of ids) {
    const [rows] = await connection.execute('SELECT name, price, stock_quantity FROM bouquets WHERE bouquet_id = ? FOR UPDATE', [key]);
    if (!rows.length) throw new HttpError(400, 'Букет #' + key + ' не найден');
    const delta = (newItems.get(key) || 0) - (old.get(key) || 0);
    if (delta > Number(rows[0].stock_quantity)) throw new HttpError(409, 'Недостаточно товара «' + rows[0].name + '». Доступно для добавления: ' + rows[0].stock_quantity);
    if (delta !== 0) await connection.execute('UPDATE bouquets SET stock_quantity = stock_quantity - ? WHERE bouquet_id = ?', [delta, key]);
    prices.set(key, rows[0].price);
  }
  return prices;
}

async function saveItems(connection, orderId, oldLines, items, prices) {
  const existing = new Map();
  for (const line of oldLines) {
    const key = Number(line.bouquet_id);
    if (!existing.has(key)) existing.set(key, []);
    existing.get(key).push(line);
  }
  for (const [bouquet, lines] of existing) {
    if (!items.has(bouquet)) {
      for (const line of lines) await connection.execute('DELETE FROM order_items WHERE order_item_id = ?', [line.order_item_id]);
      continue;
    }
    const total = lines.reduce((sum,line) => sum + Number(line.quantity), 0);
    if (items.get(bouquet) === total) continue;
    if (lines.length > 1) throw new HttpError(409, 'В исходном заказе несколько строк одного букета. Для изменения количества сначала устраните дубликаты.');
    await connection.execute('UPDATE order_items SET quantity = ? WHERE order_item_id = ?', [items.get(bouquet), lines[0].order_item_id]);
  }
  for (const [bouquet, quantity] of items) {
    if (!existing.has(bouquet)) await connection.execute('INSERT INTO order_items (order_id, bouquet_id, quantity, unit_price) VALUES (?, ?, ?, ?)', [orderId, bouquet, quantity, prices.get(bouquet)]);
  }
}

export async function saveOrder(orderId, body) {
  const schema = await getSchema();
  const order = readOrder(body, schema);
  const savedId = await transaction(async connection => {
    if (orderId) {
      const [rows] = await connection.execute('SELECT order_id FROM orders WHERE order_id = ? FOR UPDATE', [orderId]);
      if (!rows.length) throw new HttpError(404, 'Заказ не найден');
    }
    await ensureReferences(connection, order, schema, orderId);
    const lines = await existingItems(connection, orderId);
    const prices = await adjustStock(connection, lines, order.items);
    const parameters = [order.client, order.courier, order.placed, order.delivery, order.status, Number(order.custom), order.customPrice];
    if (orderId) {
      await connection.execute('UPDATE orders SET client_id=?, courier_id=?, order_date=?, delivery_date=?, status=?, is_custom=?, custom_price=? WHERE order_id=?', [...parameters,orderId]);
    } else {
      const [result] = await connection.execute('INSERT INTO orders (client_id, courier_id, order_date, delivery_date, status, is_custom, custom_price) VALUES (?,?,?,?,?,?,?)', parameters);
      orderId = result.insertId;
    }
    await saveItems(connection, orderId, lines, order.items, prices);
    return orderId;
  });
  return getOrder(savedId);
}

export async function deleteOrder(orderId) {
  await transaction(async connection => {
    const [rows] = await connection.execute('SELECT order_id FROM orders WHERE order_id = ? FOR UPDATE',[orderId]);
    if (!rows.length) throw new HttpError(404, 'Заказ не найден');
    const old = await existingItems(connection, orderId);
    await adjustStock(connection, old, new Map());
    await connection.execute('DELETE FROM order_items WHERE order_id = ?', [orderId]);
    await connection.execute('DELETE FROM orders WHERE order_id = ?', [orderId]);
  });
}
