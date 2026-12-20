-- PostgreSQL 16 core layer DDL (matches PROJECT_SPEC B6 / Step 4)
DROP SCHEMA IF EXISTS core CASCADE;
CREATE SCHEMA core;

CREATE TABLE core.customers AS
SELECT customer_id, customer_unique_id,
       lpad(customer_zip_code_prefix, 5, '0') AS zip_prefix,
       customer_city AS city, customer_state AS state
FROM raw.customers;
ALTER TABLE core.customers ADD PRIMARY KEY (customer_id);

CREATE TABLE core.sellers AS
SELECT seller_id, lpad(seller_zip_code_prefix, 5, '0') AS zip_prefix,
       seller_city AS city, seller_state AS state
FROM raw.sellers;
ALTER TABLE core.sellers ADD PRIMARY KEY (seller_id);

CREATE TABLE core.locations AS
SELECT lpad(geolocation_zip_code_prefix, 5, '0') AS zip_prefix,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY geolocation_lat::float) AS lat,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY geolocation_lng::float) AS lng,
  mode() WITHIN GROUP (ORDER BY geolocation_city) AS city,
  mode() WITHIN GROUP (ORDER BY geolocation_state) AS state
FROM raw.geolocation GROUP BY 1;
ALTER TABLE core.locations ADD PRIMARY KEY (zip_prefix);

CREATE TABLE core.categories AS
SELECT product_category_name AS category_name,
       product_category_name_english AS category_name_english
FROM raw.product_category_name_translation;
INSERT INTO core.categories
SELECT DISTINCT coalesce(product_category_name, 'unknown'),
       coalesce(product_category_name, 'unknown')
FROM raw.products
WHERE coalesce(product_category_name, 'unknown')
      NOT IN (SELECT category_name FROM core.categories);
ALTER TABLE core.categories ADD PRIMARY KEY (category_name);

CREATE TABLE core.products AS
SELECT product_id,
  coalesce(product_category_name, 'unknown') AS category_name,
  product_name_lenght::numeric::int AS name_length,
  product_description_lenght::numeric::int AS description_length,
  product_photos_qty::numeric::int AS photos,
  product_weight_g::numeric AS weight_g,
  product_length_cm::numeric AS length_cm,
  product_height_cm::numeric AS height_cm,
  product_width_cm::numeric AS width_cm
FROM raw.products;
ALTER TABLE core.products ADD PRIMARY KEY (product_id),
  ADD FOREIGN KEY (category_name) REFERENCES core.categories;

CREATE TABLE core.orders AS
SELECT order_id, customer_id, order_status AS status,
  order_purchase_timestamp::timestamp AS purchased_at,
  order_approved_at::timestamp AS approved_at,
  order_delivered_carrier_date::timestamp AS carrier_at,
  order_delivered_customer_date::timestamp AS delivered_at,
  order_estimated_delivery_date::timestamp AS estimated_at
FROM raw.orders;
ALTER TABLE core.orders ADD PRIMARY KEY (order_id),
  ADD FOREIGN KEY (customer_id) REFERENCES core.customers;

CREATE TABLE core.order_items AS
SELECT order_id, order_item_id::int, product_id, seller_id,
  price::numeric(12,2), freight_value::numeric(12,2),
  shipping_limit_date::timestamp
FROM raw.order_items;
ALTER TABLE core.order_items ADD PRIMARY KEY (order_id, order_item_id),
  ADD FOREIGN KEY (order_id) REFERENCES core.orders,
  ADD FOREIGN KEY (product_id) REFERENCES core.products,
  ADD FOREIGN KEY (seller_id) REFERENCES core.sellers;

CREATE TABLE core.payments AS
SELECT order_id, payment_sequential::int, payment_type,
  payment_installments::int AS installments,
  payment_value::numeric(12,2)
FROM raw.order_payments;
ALTER TABLE core.payments ADD PRIMARY KEY (order_id, payment_sequential),
  ADD FOREIGN KEY (order_id) REFERENCES core.orders;

CREATE TABLE core.reviews AS
SELECT review_id, order_id, review_score::int AS score,
  review_comment_title AS title, review_comment_message AS message,
  review_creation_date::timestamp AS created_at,
  review_answer_timestamp::timestamp AS answered_at
FROM raw.order_reviews;
ALTER TABLE core.reviews ADD PRIMARY KEY (review_id, order_id),
  ADD FOREIGN KEY (order_id) REFERENCES core.orders;
