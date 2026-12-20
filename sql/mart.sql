-- PostgreSQL 16 reporting mart DDL (matches PROJECT_SPEC B6 / Step 5)
DROP SCHEMA IF EXISTS mart CASCADE;
CREATE SCHEMA mart;

CREATE TABLE mart.daily_sales AS
SELECT o.purchased_at::date AS day, c.state, p.category_name,
  sum(i.price) AS revenue, sum(i.freight_value) AS freight,
  count(*) AS units, count(DISTINCT o.order_id) AS orders
FROM core.orders o
JOIN core.customers c USING (customer_id)
JOIN core.order_items i USING (order_id)
JOIN core.products p USING (product_id)
WHERE o.status = 'delivered'
GROUP BY 1, 2, 3;

CREATE TABLE mart.delivery AS
SELECT o.order_id, c.state, o.purchased_at::date AS day,
  extract(epoch FROM (o.delivered_at - o.purchased_at)) / 86400.0 AS delivery_days,
  CASE WHEN o.delivered_at IS NOT NULL AND o.estimated_at IS NOT NULL
       THEN (o.delivered_at > o.estimated_at) ELSE NULL END AS is_late
FROM core.orders o
JOIN core.customers c USING (customer_id)
WHERE o.status = 'delivered';

CREATE TABLE mart.customer_360 AS
WITH spend AS (
  SELECT order_id, sum(price) AS value
  FROM core.order_items GROUP BY order_id
),
rev AS (
  SELECT order_id, avg(score) AS avg_score
  FROM core.reviews GROUP BY order_id
),
base AS (
  SELECT c.customer_unique_id,
    max(o.purchased_at)::date AS last_order,
    DATE '2018-08-31' - max(o.purchased_at)::date AS recency_days,
    count(*) AS frequency,
    sum(s.value) AS monetary,
    avg(r.avg_score) AS avg_review
  FROM core.orders o
  JOIN core.customers c USING (customer_id)
  JOIN spend s USING (order_id)
  LEFT JOIN rev r USING (order_id)
  WHERE o.status = 'delivered' AND o.purchased_at < DATE '2018-09-01'
  GROUP BY 1
),
pct AS (
  SELECT percentile_cont(0.80) WITHIN GROUP (ORDER BY monetary) AS p80 FROM base
)
SELECT b.*,
  CASE
    WHEN b.frequency >= 2 THEN 'Loyal'
    WHEN b.recency_days <= 90 THEN 'New'
    WHEN b.recency_days > 180 AND b.monetary >= p.p80 THEN 'High-value inactive'
    WHEN b.recency_days > 180 THEN 'Inactive'
    ELSE 'Occasional'
  END AS segment
FROM base b CROSS JOIN pct p;

CREATE TABLE mart.product_performance AS
WITH rev AS (
  SELECT order_id, avg(score) AS avg_score FROM core.reviews GROUP BY order_id
)
SELECT i.product_id, cat.category_name_english AS category,
  date_trunc('month', o.purchased_at)::date AS month,
  sum(i.price) AS revenue, sum(i.freight_value) AS freight,
  count(*) AS units, count(DISTINCT o.order_id) AS orders,
  avg(r.avg_score) AS avg_rating
FROM core.order_items i
JOIN core.orders o USING (order_id)
JOIN core.products p USING (product_id)
JOIN core.categories cat USING (category_name)
LEFT JOIN rev r USING (order_id)
WHERE o.status = 'delivered'
GROUP BY 1, 2, 3;
