# Config is copied into the image. Coolify's persistent dir has turned these
# files into directories, and Docker will not mount a directory onto a file.
FROM envoyproxy/envoy:v1.39.1

USER root
COPY selfhost/volumes/api/envoy/envoy.yaml /etc/envoy/envoy.yaml
COPY selfhost/volumes/api/envoy/cds.yaml /etc/envoy/cds.yaml
COPY selfhost/volumes/api/envoy/lds.template.yaml /etc/envoy/lds.template.yaml
COPY selfhost/volumes/api/envoy/run-envoy.sh /run-envoy.sh
RUN chmod 755 /run-envoy.sh && chown -R envoy:envoy /etc/envoy

USER envoy
ENTRYPOINT ["/bin/sh", "/run-envoy.sh"]
