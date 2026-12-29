import express from 'express';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { getSchema } from './schema.js';
import { id, HttpError } from './validation.js';
import { listCatalog, getCatalog, createCatalog, updateCatalog, deleteCatalog } from './catalog.js';
import { listOrders, getOrder, saveOrder, deleteOrder, availableCouriers } from './orders.js';
import { report, savedReport, generateReport, queryList, runQuery } from './reports.js';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({limit:'256kb'}));

app.get('/api/health', async (req,res) => {
  await pool.query('SELECT 1');
  await getSchema();
  res.json({ok:true});
});
app.get('/api/schema', async (req,res) => res.json(await getSchema()));

app.get('/api/couriers/available', async (req,res) => res.json(await availableCouriers(req.query)));
app.get('/api/orders', async (req,res) => res.json(await listOrders()));
app.get('/api/orders/:id', async (req,res) => res.json(await getOrder(id(req.params.id))));
app.post('/api/orders', async (req,res) => {
  const order = await saveOrder(null,req.body);
  res.status(201).location('/api/orders/' + order.order_id).json(order);
});
app.put('/api/orders/:id', async (req,res) => res.json(await saveOrder(id(req.params.id),req.body)));
app.delete('/api/orders/:id', async (req,res) => {
  await deleteOrder(id(req.params.id));
  res.status(204).end();
});

app.get('/api/reports', async (req,res) => res.json(await report(req.query)));
app.get('/api/reports/saved', async (req,res) => res.json(await savedReport(req.query)));
app.post('/api/reports', async (req,res) => res.status(201).json(await generateReport(req.body)));
app.get('/api/queries', (req,res) => res.json(queryList));
app.get('/api/queries/:kind', async (req,res) => res.json(await runQuery(req.params.kind,req.query)));

app.get('/api/:resource', async (req,res) => res.json(await listCatalog(req.params.resource)));
app.get('/api/:resource/:id', async (req,res) => res.json(await getCatalog(req.params.resource,id(req.params.id))));
app.post('/api/:resource', async (req,res) => {
  const row=await createCatalog(req.params.resource,req.body);
  res.status(201).location('/api/' + req.params.resource + '/' + row[req.params.resource === 'bouquets' ? 'bouquet_id' : req.params.resource === 'clients' ? 'client_id' : 'courier_id']).json(row);
});
app.put('/api/:resource/:id', async (req,res) => res.json(await updateCatalog(req.params.resource,id(req.params.id),req.body)));
app.delete('/api/:resource/:id', async (req,res) => {
  await deleteCatalog(req.params.resource,id(req.params.id));
  res.status(204).end();
});
app.use('/api', (req,res) => res.status(404).json({error:'Маршрут не найден'}));
app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url))));
app.use((req,res)=>res.status(404).send('Страница не найдена'));
app.use((error,req,res,next)=>{
  if (res.headersSent) return next(error);
  if (error instanceof HttpError || error.status) return res.status(error.status).json({error:error.message});
  const messages = {
    ER_DUP_ENTRY: [409,'Запись с таким уникальным значением уже существует'],
    ER_ROW_IS_REFERENCED_2: [409,'Запись используется другими таблицами'],
    ER_NO_REFERENCED_ROW_2: [409,'Связанная запись не найдена'],
    ER_BAD_NULL_ERROR: [400,'Не заполнено обязательное поле'],
    ER_NO_DEFAULT_FOR_FIELD: [400,'Не заполнено обязательное поле базы данных'],
    ER_DATA_TOO_LONG: [400,'Превышена допустимая длина поля'],
    ER_WARN_DATA_OUT_OF_RANGE: [400,'Число выходит за допустимые пределы'],
    ER_SIGNAL_EXCEPTION: [409,error.sqlMessage || 'Операция отклонена триггером или процедурой'],
    ER_ACCESS_DENIED_ERROR: [503,'MySQL отклонил подключение. Проверьте DB_USER и DB_PASSWORD в .env'],
    ER_BAD_DB_ERROR: [503,'Схема MySQL не найдена. Проверьте DB_NAME в .env'],
    ECONNREFUSED: [503,'MySQL Server недоступен. Проверьте, что служба запущена'],
    ER_LOCK_DEADLOCK: [409,'Конфликт изменений. Повторите операцию'],
    ER_LOCK_WAIT_TIMEOUT: [409,'База занята. Повторите операцию']
  };
  if (messages[error.code]) return res.status(messages[error.code][0]).json({error:messages[error.code][1]});
  console.error(error.code || error.name, error.message);
  res.status(500).json({error:'Ошибка сервера. Проверьте консоль Node.js и структуру БД.'});
});
