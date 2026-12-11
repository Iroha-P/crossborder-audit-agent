# Build from the repository root with -f services/vision-worker/Dockerfile.
FROM python:3.11-slim

WORKDIR /opt/crossborder/services/vision-worker
COPY services/vision-worker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/vision-worker/app ./app
COPY datasets/samples /opt/crossborder/datasets/samples
RUN mkdir crops

EXPOSE 8001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
