select id, tenant_id, client_id, provider_payment_method_id, brand, is_default, deleted_at
  from public.saved_payment_methods
 order by created_at desc limit 8;
select count(*) as total_rows from public.saved_payment_methods;
