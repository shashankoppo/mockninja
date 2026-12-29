FROM supabase/postgres:17.6.1.136

USER root
COPY docker/db-start.sh /db-start.sh
COPY docker/db-repair.sql /db-repair.sql
COPY docker/ensure-admin.sql /ensure-admin.sql
COPY docker/db-inspect.sql /db-inspect.sql
COPY supabase/migrations /migrations
RUN chmod 755 /db-start.sh

ENTRYPOINT ["/bin/sh", "/db-start.sh"]
