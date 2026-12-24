-- Rolls back nothing destructive: PostgreSQL cannot drop an enum value. 'outward_payment_delayed' is harmless if unused. To stop its use, roll back the application code (lib/outwardPayments.ts notifyCustomerOfDelay).
SELECT 1;
