-- Dad #1289: Notes on a product. Dad #1301: the supplier's own product code beside ours ("Product code internal").
ALTER TABLE products ADD COLUMN notes TEXT;
ALTER TABLE products ADD COLUMN supplier_product_code TEXT;
