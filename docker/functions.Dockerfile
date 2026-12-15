FROM supabase/edge-runtime:v1.76.2

# Baked in so a missing host directory cannot hide the function code.
# A bind-mount of a directory Docker created by mistake did that to the gateway.
COPY selfhost/volumes/functions /home/deno/functions
