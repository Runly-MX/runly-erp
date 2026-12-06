-- Synthetic legacy data (pre-F02-A schema): two companies, receipts numbered by the old per-company counter.
INSERT INTO company(id,name,slug,created_at,updated_at) VALUES
 ('01900000-0000-7000-8000-0000000000a1','Legacy A','legacy-a',now(),now()),
 ('01900000-0000-7000-8000-0000000000b1','Legacy B','legacy-b',now(),now());
INSERT INTO user_profile(id,auth_user_id,email,display_name,created_at,updated_at) VALUES
 ('01900000-0000-7000-8000-0000000000c1','01900000-0000-7000-8000-0000000000c2','legacy@example.test','Legacy',now(),now());
INSERT INTO pos_outlet(id,company_id,name,mode,created_at,updated_at) VALUES
 ('01900000-0000-7000-8000-0000000000a2','01900000-0000-7000-8000-0000000000a1','Centro','RETAIL',now(),now());
INSERT INTO pos_order(id,company_id,outlet_id,order_number,created_by_id,updated_at) VALUES
 ('01900000-0000-7000-8000-0000000000a3','01900000-0000-7000-8000-0000000000a1','01900000-0000-7000-8000-0000000000a2',1,'01900000-0000-7000-8000-0000000000c1',now());
INSERT INTO pos_receipt(id,company_id,order_id,receipt_number,kind,payload,created_at) VALUES
 ('01900000-0000-7000-8000-0000000000a4','01900000-0000-7000-8000-0000000000a1','01900000-0000-7000-8000-0000000000a3',1,'SALE','{}',now()),
 ('01900000-0000-7000-8000-0000000000a5','01900000-0000-7000-8000-0000000000a1','01900000-0000-7000-8000-0000000000a3',2,'REPRINT','{}',now()),
 ('01900000-0000-7000-8000-0000000000a6','01900000-0000-7000-8000-0000000000a1','01900000-0000-7000-8000-0000000000a3',3,'REFUND','{}',now());
