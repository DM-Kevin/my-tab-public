FROM python:3.13-slim
WORKDIR /app
COPY requirements.lock.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt && useradd -m dashboard && mkdir /data && chown dashboard /data
COPY app.py monitoring.py ./
USER dashboard
ENV TAB_DATABASE=/data/dashboard.db
EXPOSE 8765
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8765", "--no-access-log"]
