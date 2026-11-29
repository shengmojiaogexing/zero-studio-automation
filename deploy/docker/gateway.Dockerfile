FROM python:3.12-slim
WORKDIR /app
COPY services/im-gateway/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY services/im-gateway/ ./
RUN mkdir -p /data
ENV IM_GATEWAY_PORT=8090
EXPOSE 8090
CMD ["python", "main.py"]
