-- Removes every client, supplier, product, project, document, payment, bank account, employee and
-- salary run, so the real FileMaker data can be imported into a clean CRM. Run it ONCE, before the import:
--
--   npx wrangler d1 export elec-crm-db --remote --output=before-clear.sql      (safety copy first)
--   npx wrangler d1 execute elec-crm-db --remote --file=scripts/clear-business-data.sql
--
-- Kept: divisions, users and their permissions, approvers, sender emails, email and letter templates,
-- settings (VAT, salary rules), exchange rates, import column mappings and the audit log.
-- Uploaded files stay in R2 but are no longer linked to anything.
-- Document numbering restarts at 001; set a continuation in Admin › Document numbering if needed.
PRAGMA defer_foreign_keys = ON;
DELETE FROM notifications;
DELETE FROM approval_actions;
DELETE FROM attachments;
DELETE FROM doc_links;
DELETE FROM email_log;
DELETE FROM payment_allocations;
DELETE FROM bank_transactions;
DELETE FROM stock_movements;
DELETE FROM goods_receipt_lines;
DELETE FROM goods_receipts;
DELETE FROM salary_run_lines;
DELETE FROM salary_runs;
DELETE FROM attendance;
DELETE FROM letters;
DELETE FROM delivery_note_lines;
DELETE FROM delivery_notes;
DELETE FROM invoice_lines;
DELETE FROM invoices;
DELETE FROM client_purchase_orders;
DELETE FROM estimate_lines;
DELETE FROM estimates;
DELETE FROM expenses;
DELETE FROM supplier_po_lines;
DELETE FROM supplier_purchase_orders;
DELETE FROM rfq_lines;
DELETE FROM rfqs;
DELETE FROM amc_visits;
DELETE FROM amc_contracts;
DELETE FROM payments_received;
DELETE FROM bank_accounts;
DELETE FROM employees;
DELETE FROM uc_furniture;
DELETE FROM uc_charges;
DELETE FROM uc_rent_receipts;
DELETE FROM uc_leases;
DELETE FROM uc_units;
DELETE FROM projects;
DELETE FROM contacts;
DELETE FROM client_divisions;
DELETE FROM clients;
DELETE FROM products;
DELETE FROM supplier_contacts;
DELETE FROM suppliers;
DELETE FROM import_batches;
DELETE FROM number_sequences;
INSERT INTO audit_log (entity_type, entity_id, action, summary) VALUES ('database', 0, 'delete', 'All business data cleared before the real data import (scripts/clear-business-data.sql)');
