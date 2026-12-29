import { pool } from './db.js';
import { resources, ident, getSchema } from './schema.js';
import { fields, HttpError } from './validation.js';

export function specFor(name) {
  if (!Object.hasOwn(resources, name) || name === 'orders') throw new HttpError(404, 'Раздел не найден');
  return resources[name];
}

export async function listCatalog(name) {
  const { key } = specFor(name);
  const schema = (await getSchema())[name];
  const columns = schema.fields.map(f => ident(f.name)).join(', ');
  const [rows] = await pool.query('SELECT ' + columns + ' FROM ' + ident(name) + ' ORDER BY ' + ident(key) + ' DESC');
  return rows;
}

export async function getCatalog(name, id) {
  const { key } = specFor(name);
  const schema = (await getSchema())[name];
  const [rows] = await pool.execute('SELECT ' + schema.fields.map(f => ident(f.name)).join(', ') +
    ' FROM ' + ident(name) + ' WHERE ' + ident(key) + ' = ?', [id]);
  if (!rows.length) throw new HttpError(404, 'Запись не найдена');
  return rows[0];
}

export async function createCatalog(name, body) {
  specFor(name);
  const schema = (await getSchema())[name];
  const values = fields(body, schema, true);
  if (name === 'bouquets') {
    for (const key of ['code','name','price']) if (values[key] === undefined || values[key] === null) throw new HttpError(400, 'Заполните шифр, название и цену');
  }
  const stamp = schema.fields.find(f => f.name === 'created_at' && !f.nullable && !f.hasDefault);
  if (stamp) values.created_at = new Date().toISOString().slice(0,19).replace('T',' ');
  const columns = Object.keys(values);
  if (!columns.length) throw new HttpError(400, 'Заполните данные');
  const [result] = await pool.execute('INSERT INTO ' + ident(name) + ' (' + columns.map(ident).join(', ') + ') VALUES (' + columns.map(() => '?').join(', ') + ')', Object.values(values));
  return getCatalog(name, result.insertId);
}

export async function updateCatalog(name, id, body) {
  const { key } = specFor(name);
  await getCatalog(name, id);
  const schema = (await getSchema())[name];
  const values = fields(body, schema, false);
  const columns = Object.keys(values);
  if (!columns.length) throw new HttpError(400, 'Нет данных для изменения');
  await pool.execute('UPDATE ' + ident(name) + ' SET ' + columns.map(k => ident(k) + ' = ?').join(', ') + ' WHERE ' + ident(key) + ' = ?', [...Object.values(values), id]);
  return getCatalog(name, id);
}

export async function deleteCatalog(name, id) {
  const { key } = specFor(name);
  if (name === 'bouquets' || name === 'clients' || name === 'couriers') {
    const relation = name === 'bouquets' ? ['order_items','bouquet_id'] : ['orders',key];
    const [linked] = await pool.execute('SELECT 1 FROM ' + ident(relation[0]) + ' WHERE ' + ident(relation[1]) + ' = ? LIMIT 1', [id]);
    if (linked.length) throw new HttpError(409, 'Запись связана с заказами. Сначала удалите или измените связанные заказы.');
  }
  const [result] = await pool.execute('DELETE FROM ' + ident(name) + ' WHERE ' + ident(key) + ' = ?', [id]);
  if (!result.affectedRows) throw new HttpError(404, 'Запись не найдена');
}
