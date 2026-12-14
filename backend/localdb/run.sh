#!/bin/bash
# Local-engine verification driver. Refuses to run against anything except the disposable local database s3_verify on 127.0.0.1:54350.
# Never reads or writes any other database; uses no credentials (trust auth on loopback); VFD_MOCK_MODE is forced to true.
set -u
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"; export VFD_MOCK_MODE=true
HOST=127.0.0.1; PORT=54350; DB=s3_verify
[ "$VFD_MOCK_MODE" = "true" ] || { echo "VFD_MOCK_MODE must be true"; exit 2; }
ident=$(psql -h $HOST -p $PORT -U postgres -d $DB -Atc "select current_database()||'@'||host(inet_server_addr())||':'||inet_server_port()" 2>&1)
[ "$ident" = "$DB@$HOST:$PORT" ] || { echo "REFUSING: target identity is '$ident', expected $DB@$HOST:$PORT"; exit 2; }
echo "target: $ident"
psql -h $HOST -p $PORT -U postgres -d $DB -X -f "$(dirname "$0")/sql/$1"
