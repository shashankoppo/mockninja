FROM supabase/supavisor:2.9.12

# Baked in so a host directory cannot replace this file. That mount
# made the pooler exit on every start.
COPY selfhost/volumes/pooler/pooler.exs /etc/pooler/pooler.exs
