-- Dad #1593: a free exchange rate per product; Cost QAR = cost price x Rate QAR (else the Admin rate of the currency).
ALTER TABLE `products` ADD `rate_qar_milli` integer;
