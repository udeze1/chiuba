do $$ declare r text := ''; v uuid; begin
  select id into v from ledger_entries limit 1;
  begin update ledger_entries set amount = amount where id = v; r := r || 'ledger UPDATE: ALLOWED (BAD); '; exception when others then r := r || 'ledger UPDATE refused; '; end;
  begin delete from ledger_entries where id = v; r := r || 'ledger DELETE: ALLOWED (BAD); '; exception when others then r := r || 'ledger DELETE refused; '; end;
  select id into v from audit_logs limit 1;
  begin update audit_logs set action = action where id = v; r := r || 'audit UPDATE: ALLOWED (BAD); '; exception when others then r := r || 'audit UPDATE refused; '; end;
  begin delete from audit_logs where id = v; r := r || 'audit DELETE: ALLOWED (BAD); '; exception when others then r := r || 'audit DELETE refused; '; end;
  begin truncate audit_logs; r := r || 'audit TRUNCATE: ALLOWED (BAD); '; exception when others then r := r || 'audit TRUNCATE refused; '; end;
  raise exception 'APPEND-ONLY CHECK: %', r;
end $$;
