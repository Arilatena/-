export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function id(value, label = 'ID') {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) {
    throw new HttpError(400, label + ': требуется положительное целое число');
  }
  return Number(value);
}

export function number(value, label, { integer = false, min = 0, max = 99999999.99 } = {}) {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean' || !Number.isFinite(Number(value))) {
    throw new HttpError(400, label + ': требуется число');
  }
  const result = Number(value);
  if (result < min || result > max || (integer && !Number.isInteger(result))) {
    throw new HttpError(400, label + ': недопустимое значение');
  }
  return result;
}

export function date(value, label, onlyDate = false) {
  const text = String(value).replace('T', ' ');
  const pattern = onlyDate ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/;
  if (!pattern.test(text)) throw new HttpError(400, label + ': неверный формат даты');
  const iso = text.slice(0, 10);
  const parsed = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ||
      (!onlyDate && (+text.slice(11, 13) > 23 || +text.slice(14, 16) > 59 || +(text.slice(17,19) || 0) > 59))) {
    throw new HttpError(400, label + ': неверная дата');
  }
  return onlyDate ? text : text.length === 16 ? text + ':00' : text;
}

export function fields(body, schema, creating) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Ожидается JSON-объект');
  const values = {};
  for (const field of schema.fields.filter(f => !f.readOnly)) {
    const value = body[field.name];
    if (value === undefined || (value === '' && field.hasDefault && creating)) {
      if (creating && field.required) throw new HttpError(400, 'Заполните поле «' + field.label + '»');
      continue;
    }
    if (value === null || value === '') {
      if (field.nullable) { values[field.name] = null; continue; }
      if (field.input === 'text' || field.input === 'textarea') {
        if (!field.required && !['name','code','last_name','first_name','phone'].includes(field.name)) { values[field.name] = ''; continue; }
      }
      throw new HttpError(400, 'Заполните поле «' + field.label + '»');
    }
    if (field.input === 'number') {
      values[field.name] = number(value, field.label, { integer: /int/.test(field.type), min: 0, max: /int/.test(field.type) ? 2147483647 : 99999999.99 });
    } else if (field.input === 'select') {
      if (!field.choices.includes(value)) throw new HttpError(400, field.label + ': недопустимый вариант');
      values[field.name] = value;
    } else if (field.input === 'date' || field.input === 'datetime-local') {
      values[field.name] = date(value, field.label, field.input === 'date');
    } else {
      const text = String(value).trim();
      if (!text && (field.required || ['name','code','last_name','first_name','phone'].includes(field.name))) throw new HttpError(400, 'Заполните поле «' + field.label + '»');
      if (field.maxLength && text.length > field.maxLength) throw new HttpError(400, field.label + ': слишком длинное значение');
      values[field.name] = text;
    }
  }
  return values;
}

export function normalizeItems(input) {
  if (!Array.isArray(input)) throw new HttpError(400, 'Укажите позиции заказа');
  if (input.length > 100) throw new HttpError(400, 'Не более 100 позиций в заказе');
  const items = new Map();
  for (const line of input) {
    const bouquet = id(line.bouquet_id, 'Букет');
    const quantity = number(line.quantity, 'Количество', { integer: true, min: 1, max: 1000000 });
    const combined = (items.get(bouquet) || 0) + quantity;
    if (combined > 1000000) throw new HttpError(400, 'Слишком большое количество');
    items.set(bouquet, combined);
  }
  return items;
}
