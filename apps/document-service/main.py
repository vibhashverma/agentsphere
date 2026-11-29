from fastapi import FastAPI, File, HTTPException, UploadFile

from pipeline import PipelineError, process

app = FastAPI(title="AgentSphere document-service", version="0.1.0")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/v1/process")
async def process_file(file: UploadFile = File(...)):
    """Stateless: returns chunks + embeddings. Tenant ownership and persistence stay in the Express API."""
    data = await file.read()
    try:
        return process(file.filename or "", data)
    except PipelineError as e:
        raise HTTPException(status_code=422, detail=str(e))
