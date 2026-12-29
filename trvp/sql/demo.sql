CREATE DATABASE IF NOT EXISTS kalinina_trvp_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE kalinina_trvp_demo;

CREATE TABLE IF NOT EXISTS bouquets (
    bouquet_id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    price DECIMAL(10,2) NOT NULL,
    description TEXT NULL,
    stock_quantity INT NOT NULL DEFAULT 0,
    CHECK (price >= 0),
    CHECK (stock_quantity >= 0)
);

CREATE TABLE IF NOT EXISTS clients (
    client_id INT AUTO_INCREMENT PRIMARY KEY,
    last_name VARCHAR(80) NOT NULL,
    first_name VARCHAR(80) NOT NULL,
    patronymic VARCHAR(80) NULL,
    phone VARCHAR(32) NOT NULL,
    address VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS couriers (
    courier_id INT AUTO_INCREMENT PRIMARY KEY,
    last_name VARCHAR(80) NOT NULL,
    first_name VARCHAR(80) NOT NULL,
    patronymic VARCHAR(80) NULL,
    birth_date DATE NOT NULL,
    hire_date DATE NOT NULL,
    fire_date DATE NULL,
    address VARCHAR(255) NULL,
    phone VARCHAR(32) NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
    order_id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    courier_id INT NULL,
    order_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivery_date DATETIME NULL,
    status ENUM('new','in_delivery','delivered') NOT NULL DEFAULT 'new',
    is_custom TINYINT(1) NOT NULL DEFAULT 0,
    custom_price DECIMAL(10,2) NOT NULL DEFAULT 0,
    FOREIGN KEY (client_id) REFERENCES clients(client_id),
    FOREIGN KEY (courier_id) REFERENCES couriers(courier_id),
    CHECK (custom_price >= 0)
);

CREATE TABLE IF NOT EXISTS order_items (
    order_item_id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL,
    bouquet_id INT NOT NULL,
    quantity INT NOT NULL,
    unit_price DECIMAL(10,2) NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(order_id),
    FOREIGN KEY (bouquet_id) REFERENCES bouquets(bouquet_id),
    CHECK (quantity > 0),
    CHECK (unit_price >= 0),
    UNIQUE KEY (order_id,bouquet_id)
);

CREATE TABLE IF NOT EXISTS monthly_reports (
    report_id INT AUTO_INCREMENT PRIMARY KEY,
    year INT NOT NULL,
    month INT NOT NULL,
    total_sales DECIMAL(14,2) NOT NULL,
    total_quantity INT NOT NULL,
    bouquet_count INT NOT NULL,
    custom_orders_count INT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY (year,month)
);

INSERT IGNORE INTO bouquets (bouquet_id,code,name,price,description,stock_quantity) VALUES
(1,'B-001','Белые розы',2900,'Букет белых роз с зеленью',15),
(2,'B-002','Весенний сад',3450,'Тюльпаны и альстромерии',25),
(3,'B-003','Нежность',4200,'Розовые розы и эустомы',20),
(4,'B-004','Солнечный день',2600,'Герберы и хризантемы',30),
(5,'B-005','Лавандовый вечер',5100,'Сезонные цветы в сиреневых тонах',10);

INSERT IGNORE INTO clients (client_id,last_name,first_name,patronymic,phone,address,created_at) VALUES
(1,'Соколова','Мария','Игоревна','8120000001','Тестовый адрес 1','2013-04-15 10:00:00'),
(2,'Орлова','Елена',NULL,'8120000002','Тестовый адрес 2','2020-03-10 12:00:00'),
(3,'Волков','Артём',NULL,'0000000003','Тестовый адрес 3',NOW());

INSERT IGNORE INTO couriers (courier_id,last_name,first_name,patronymic,birth_date,hire_date,fire_date,address,phone) VALUES
(1,'Миронов','Илья',NULL,'1997-08-20','2019-12-01',NULL,'Тестовый адрес 4','0000000004'),
(2,'Белов','Денис',NULL,'1994-02-11','2019-10-01',NULL,'Тестовый адрес 5','0000000005'),
(3,'Лебедева','Анна',NULL,'2000-09-04','2020-01-15',NULL,'Тестовый адрес 6','0000000006');

INSERT IGNORE INTO orders (order_id,client_id,courier_id,order_date,delivery_date,status,is_custom,custom_price) VALUES
(1,1,1,'2020-03-10 09:00:00','2020-03-10 14:30:00','delivered',0,0),
(2,2,2,'2020-03-12 12:00:00','2020-03-13 12:30:00','delivered',0,0),
(3,1,1,'2020-03-15 09:15:00','2020-03-15 15:30:00','delivered',1,6200),
(4,3,2,NOW(),DATE_ADD(NOW(),INTERVAL 1 DAY),'new',0,0);

INSERT IGNORE INTO order_items (order_item_id,order_id,bouquet_id,quantity,unit_price) VALUES
(1,1,1,2,2900),
(2,2,2,1,3450),
(3,4,4,1,2600);

DROP PROCEDURE IF EXISTS GenerateMonthlyReport;

DELIMITER //
CREATE PROCEDURE GenerateMonthlyReport(IN p_year INT, IN p_month INT)
BEGIN
    DECLARE p_start DATE;
    DECLARE p_end DATE;
    IF p_month < 1 OR p_month > 12 OR p_year < 1900 OR p_year > 9998 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Некорректный период';
    END IF;
    SET p_start = STR_TO_DATE(CONCAT(p_year,'-',LPAD(p_month,2,'0'),'-01'),'%Y-%m-%d');
    SET p_end = DATE_ADD(p_start,INTERVAL 1 MONTH);
    IF EXISTS (SELECT 1 FROM monthly_reports WHERE year=p_year AND month=p_month) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Отчет за этот период уже существует';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM orders WHERE order_date>=p_start AND order_date<p_end) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Нет данных о продажах за указанный период';
    END IF;
    INSERT INTO monthly_reports (year,month,total_sales,total_quantity,bouquet_count,custom_orders_count)
    SELECT p_year,p_month,
           COALESCE(SUM(CASE WHEN o.is_custom=1 THEN o.custom_price ELSE
              COALESCE((SELECT SUM(oi.quantity*oi.unit_price) FROM order_items oi WHERE oi.order_id=o.order_id),0) END),0),
           (SELECT COALESCE(SUM(oi.quantity),0) FROM order_items oi JOIN orders x ON x.order_id=oi.order_id WHERE x.order_date>=p_start AND x.order_date<p_end),
           (SELECT COUNT(DISTINCT oi.bouquet_id) FROM order_items oi JOIN orders x ON x.order_id=oi.order_id WHERE x.order_date>=p_start AND x.order_date<p_end),
           COALESCE(SUM(o.is_custom=1),0)
    FROM orders o WHERE o.order_date>=p_start AND o.order_date<p_end;
    SELECT 'Отчет создан' AS message;
END//
DELIMITER ;
