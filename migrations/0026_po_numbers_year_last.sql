-- Dad #899: purchase order numbers show the year last (001-26 instead of 26-001). Numbers are always "YY-N...".
UPDATE supplier_purchase_orders SET number = substr(number, 4) || '-' || substr(number, 1, 2) WHERE number GLOB '[0-9][0-9]-[0-9]*';
UPDATE client_purchase_orders SET number = substr(number, 4) || '-' || substr(number, 1, 2) WHERE number GLOB '[0-9][0-9]-[0-9]*';
