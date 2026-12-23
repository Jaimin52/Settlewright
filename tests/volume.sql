-- Executed exclusively against a newly generated test project.
BEGIN;
INSERT INTO users SELECT 'viewer-'||n,'v'||n||'@load.invalid','Synthetic viewer','disabled',1700000000000 FROM generate_series(1,100) n;
INSERT INTO organizations SELECT 'LOAD','Load test',owner,0,1700000000000 FROM organizations WHERE name='Required MFA';
INSERT INTO members SELECT id,owner,'owner' FROM organizations WHERE id='LOAD';
INSERT INTO members SELECT 'LOAD','viewer-'||n,'viewer' FROM generate_series(1,100) n;
CREATE TEMP TABLE fixture AS SELECT n, 'bill-'||n AS bill, 'pay-'||n AS payment, (extract(epoch from now())*1000)::bigint-n::bigint*60000 AS t,CASE WHEN n<=80000 THEN 'batch-'||((n-1)/10) END AS ref FROM generate_series(1,100000) n;
INSERT INTO invoices SELECT bill,'LOAD','viewer-'||((n%100)+1),'Test invoice '||n,10000,'2026-01-01',t-1,t,0 FROM fixture;
INSERT INTO batches SELECT 'LOAD',ref,98000,98000,max(t) FROM fixture WHERE ref IS NOT NULL GROUP BY ref;
INSERT INTO payments SELECT payment,'LOAD',bill,'capture',10000,200,t,ref,bill FROM fixture;
INSERT INTO journal SELECT 'j-'||n,'LOAD',payment,'Gateway','Merchant',10000,t FROM fixture UNION ALL
 SELECT 'f-'||n,'LOAD',payment||'-fee','Merchant','Gateway',200,t FROM fixture UNION ALL
 SELECT 'b-'||reference,'LOAD','Bank:'||reference,'Bank','Gateway',received,created FROM batches WHERE org='LOAD';
COMMIT;
ANALYZE payments;
ANALYZE invoices;
ANALYZE journal;
ANALYZE batches;
