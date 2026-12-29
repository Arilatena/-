import { pool } from './db.js';

export const resources = {
  bouquets: { key: 'bouquet_id', title: 'Букеты' },
  clients: { key: 'client_id', title: 'Клиенты' },
  couriers: { key: 'courier_id', title: 'Курьеры' },
  orders: { key: 'order_id', title: 'Заказы' }
};

const labels = {
  bouquet_id: 'ID букета', client_id: 'ID клиента', courier_id: 'ID курьера',
  order_id: 'Номер заказа', code: 'Шифр', name: 'Название', price: 'Цена, ₽',
  description: 'Описание', stock_quantity: 'В наличии', last_name: 'Фамилия',
  first_name: 'Имя', patronymic: 'Отчество', phone: 'Телефон', address: 'Адрес',
  email: 'Электронная почта', birth_date: 'Дата рождения', date_of_birth: 'Дата рождения',
  hire_date: 'Дата приёма', employment_date: 'Дата приёма', date_hired: 'Дата приёма',
  fire_date: 'Дата увольнения', dismissal_date: 'Дата увольнения', termination_date: 'Дата увольнения',
  fired_date: 'Дата увольнения', date_fired: 'Дата увольнения', created_at: 'Дата регистрации',
  updated_at: 'Дата изменения', user_id: 'ID учётной записи', order_date: 'Дата заказа',
  delivery_date: 'Дата доставки', status: 'Статус', is_custom: 'Нестандартный заказ',
  custom_price: 'Цена нестандартного букета, ₽', quantity: 'Количество', unit_price: 'Цена за единицу, ₽'
};

const order = {
  bouquets: ['code', 'name', 'price', 'stock_quantity', 'description'],
  clients: ['last_name', 'first_name', 'patronymic', 'phone', 'address', 'email'],
  couriers: ['last_name', 'first_name', 'patronymic', 'phone', 'address', 'birth_date', 'hire_date', 'fire_date'],
  orders: ['client_id', 'courier_id', 'order_date', 'delivery_date', 'status', 'is_custom', 'custom_price']
};

const requiredColumns = {
  bouquets: ['bouquet_id', 'code', 'name', 'price', 'description', 'stock_quantity'],
  clients: ['client_id', 'last_name', 'first_name', 'phone'],
  couriers: ['courier_id', 'last_name'],
  orders: ['order_id', 'client_id', 'courier_id', 'order_date', 'delivery_date', 'status', 'is_custom', 'custom_price'],
  order_items: ['order_item_id', 'order_id', 'bouquet_id', 'quantity', 'unit_price']
};

export function ident(value) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) throw new Error('Недопустимый SQL-идентификатор');
  return '`' + value + '`';
}

function options(type) {
  return [...type.matchAll(/'((?:[^']|'')*)'/g)].map(match => match[1].replace(/''/g, "'"));
}

function descriptor(row, key) {
  const name = row.COLUMN_NAME;
  const type = row.DATA_TYPE;
  const readOnly = name === key || /auto_increment|generated|on update/i.test(row.EXTRA || '') ||
    ['created_at', 'updated_at'].includes(name);
  const choices = type === 'enum' ? options(row.COLUMN_TYPE) : [];
  return {
    name,
    label: labels[name] || name,
    type,
    input: name === 'is_custom' ? 'boolean' : choices.length ? 'select' :
      /^(date)$/.test(type) ? 'date' : /^(timestamp|datetime)$/.test(type) ? 'datetime-local' :
      /^(tinyint|smallint|mediumint|int|bigint|decimal|numeric|float|double)$/.test(type) ? 'number' :
      /text/.test(type) ? 'textarea' : 'text',
    choices,
    required: row.IS_NULLABLE === 'NO' && row.COLUMN_DEFAULT === null && !readOnly,
    nullable: row.IS_NULLABLE === 'YES',
    hasDefault: row.COLUMN_DEFAULT !== null,
    defaultValue: row.COLUMN_DEFAULT,
    readOnly,
    maxLength: row.CHARACTER_MAXIMUM_LENGTH ? Number(row.CHARACTER_MAXIMUM_LENGTH) : null,
    scale: row.NUMERIC_SCALE == null ? null : Number(row.NUMERIC_SCALE),
    unsigned: /unsigned/i.test(row.COLUMN_TYPE)
  };
}

export async function getSchema() {
  const [rows] = await pool.query(
    'SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, CHARACTER_MAXIMUM_LENGTH, NUMERIC_SCALE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY ORDINAL_POSITION'
  );
  const tables = {};
  for (const row of rows) (tables[row.TABLE_NAME] ||= []).push(row);
  const missing = [];
  for (const [table, columns] of Object.entries(requiredColumns)) {
    const actual = tables[table]?.map(c => c.COLUMN_NAME) || [];
    for (const column of columns) if (!actual.includes(column)) missing.push(table + '.' + column);
  }
  if (missing.length) {
    const error = new Error('В текущей БД не найдены поля: ' + missing.join(', ') + '. Проверьте имя схемы и наличие изменений из курсовой.');
    error.status = 503;
    throw error;
  }
  const result = {};
  for (const [table, spec] of Object.entries(resources)) {
    const fields = tables[table]
      .filter(row => !/password|secret|token/i.test(row.COLUMN_NAME))
      .map(row => descriptor(row, spec.key));
    const priority = [spec.key, ...order[table]];
    fields.sort((a,b) => (priority.includes(a.name) ? priority.indexOf(a.name) : 100) - (priority.includes(b.name) ? priority.indexOf(b.name) : 100));
    result[table] = { ...spec, fields };
  }
  return result;
}
