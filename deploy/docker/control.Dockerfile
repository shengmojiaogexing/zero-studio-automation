FROM python:3.12-slim
WORKDIR /app
COPY apps/control-center/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/control-center/ ./
RUN mkdir -p /data
ENV PORT=8081 DATA_DIR=/data
EXPOSE 8081
CMD ["python", "main.py"]
