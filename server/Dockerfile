FROM python:3.12-slim
RUN useradd -r -u 10001 -d /nonexistent -s /usr/sbin/nologin jamtab && mkdir /data && chown 10001 /data
COPY jamtab_server.py /app/jamtab_server.py
# Engines (Whisper/basic-pitch/Demucs/LLM wrappers) are NOT included: add them in a derived image and set *_CMD.
USER 10001
ENV JAMTAB_DATA=/data BIND=0.0.0.0 PORT=8443
EXPOSE 8443
ENTRYPOINT ["python", "/app/jamtab_server.py"]
CMD ["serve"]
