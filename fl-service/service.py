import os, threading, time
from pathlib import Path
import httpx, torch
from fastapi import FastAPI, BackgroundTasks, HTTPException
from pydantic import BaseModel
from torch.utils.data import DataLoader, Subset
from torchvision import datasets, transforms
from partition import dirichlet_partition
from fl_core import get_model, local_train, fedavg, evaluate
from data_loader import get_pathmnist_splits, partition_data

STORE = Path(os.getenv("FL_STORE", "./fl_store"))
NODE_URL = os.getenv("NODE_URL", "http://localhost:3000")
app = FastAPI(title="fl-service")
_lock = threading.Lock()
_done: dict = {}       # step_id -> callback body (idempotency)
_running: set = set()
_data: dict = {}

# ---------- storage ----------
def _save(obj, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    torch.save(obj, tmp)
    os.replace(tmp, path)

def _load(path: Path):
    return torch.load(path, map_location="cpu", weights_only=True)

def gpath(run_id, v): return STORE / run_id / f"global_v{v}.pt"
def upath(run_id, r, cid): return STORE / run_id / f"r{r}" / f"{cid}.pt"

# ---------- callback + idempotent runner ----------
def callback(body):
    for attempt in range(3):
        try:
            httpx.post(f"{NODE_URL}/internal/step-complete", json=body, timeout=10).raise_for_status()
            return
        except Exception as e:
            print(f"[fl] callback attempt {attempt+1} failed: {e}")
            time.sleep(1 + attempt)

def run_step(step_id, fn, *args):
    with _lock:
        if step_id in _done:
            body = _done[step_id]
        elif step_id in _running:
            return
        else:
            _running.add(step_id)
            body = None
    if body is None:
        try:
            body = {"step_id": step_id, "status": "done", "error": None, "result": fn(*args)}
            with _lock: _done[step_id] = body
        except Exception as e:
            body = {"step_id": step_id, "status": "failed", "error": str(e), "result": None}
        finally:
            with _lock: _running.discard(step_id)
    callback(body)

# ---------- models ----------
class InitReq(BaseModel):
    run_id: str
    seed: int = 42
    dataset: str = "pathmnist"

class TrainReq(BaseModel):
    step_id: str; run_id: str; client_id: str; round: int; model_version: int
    algorithm: str = "fedavg"; mu: float = 0.01
    local_epochs: int = 1; lr: float = 0.01; batch_size: int = 64
    seed: int = 42; dataset: str = "pathmnist"
    num_clients: int = 5; alpha: float = 0.5; partition_index: int = 0
    distribution: str = "non_iid"

class UpdateRef(BaseModel):
    client_id: str; num_samples: int

class AggReq(BaseModel):
    step_id: str; run_id: str; round: int; model_version: int
    algorithm: str = "fedavg"; updates: list[UpdateRef]
    dataset: str = "pathmnist"

class EvalReq(BaseModel):
    step_id: str; run_id: str; round: int; model_version: int; dataset: str = "pathmnist"

# ---------- step bodies ----------
def do_train(r: TrainReq):
    t0 = time.time()
    if r.dataset.lower() == "pathmnist":
        train_ds, _, _ = get_pathmnist_splits()
        parts = partition_data(distribution=r.distribution, num_clients=r.num_clients, alpha=r.alpha, seed=r.seed)
        idx = r.partition_index % len(parts)
        shard = parts[idx]
        dl = DataLoader(Subset(train_ds, shard.tolist()), batch_size=r.batch_size, shuffle=True)
    else:
        # Fallback to MNIST for backward compatibility
        tf = transforms.Compose([transforms.ToTensor(), transforms.Normalize((0.1307,), (0.3081,))])
        tr = datasets.MNIST("./data", train=True, download=True, transform=tf)
        shard = dirichlet_partition(tr.targets.numpy(), r.num_clients, r.alpha, r.seed)[r.partition_index]
        dl = DataLoader(Subset(tr, shard.tolist()), batch_size=r.batch_size, shuffle=True)

    mu = r.mu if r.algorithm.lower() == "fedprox" else 0.0
    torch.manual_seed(r.seed + r.round * 1000 + r.partition_index)

    global_weights = _load(gpath(r.run_id, r.model_version))
    res = local_train(global_weights, dl, r.local_epochs, r.lr, mu=mu, dataset=r.dataset)
    state, effective_samples, loss, acc = res

    _save(state, upath(r.run_id, r.round, r.client_id))
    return {
        "client_id": r.client_id,
        "round": r.round,
        "num_samples": len(shard),
        "train_loss": float(loss),
        "train_acc": float(acc),
        "duration_ms": int((time.time() - t0) * 1000)
    }

def do_aggregate(r: AggReq):
    t0 = time.time()
    if not r.updates:
        raise ValueError("no updates to aggregate")

    # Validate client updates and non-zero positive sample counts
    for u in r.updates:
        if not u.client_id:
            raise ValueError("client_id cannot be empty in update")
        if u.num_samples is None or u.num_samples <= 0:
            raise ValueError(f"Invalid num_samples ({u.num_samples}) for client '{u.client_id}': must be a positive integer")

    total_samples = sum(u.num_samples for u in r.updates)
    if total_samples <= 0:
        raise ValueError(f"Total samples across updates must be > 0, got {total_samples}")

    client_weights = {u.client_id: float(u.num_samples / total_samples) for u in r.updates}
    weights_sum = float(sum(client_weights.values()))

    # Verify that aggregation weights sum to 1.0 within float precision
    if abs(weights_sum - 1.0) > 1e-5:
        raise ValueError(f"Aggregation weights must sum to 1.0, got {weights_sum}")

    ups = [(_load(upath(r.run_id, r.round, u.client_id)), u.num_samples) for u in r.updates]
    nv = r.model_version + 1
    _save(fedavg(ups), gpath(r.run_id, nv))
    return {
        "round": r.round,
        "new_model_version": nv,
        "n_clients": len(ups),
        "total_samples": total_samples,
        "client_weights": client_weights,
        "weights_sum": weights_sum,
        "duration_ms": int((time.time() - t0) * 1000)
    }

def do_eval(r: EvalReq):
    if r.dataset.lower() == "pathmnist":
        _, _, test_ds = get_pathmnist_splits()
        dl = DataLoader(test_ds, batch_size=256, shuffle=False)
    else:
        tf = transforms.Compose([transforms.ToTensor(), transforms.Normalize((0.1307,), (0.3081,))])
        te = datasets.MNIST("./data", train=False, download=True, transform=tf)
        dl = DataLoader(te, batch_size=512, shuffle=False)

    acc, loss = evaluate(_load(gpath(r.run_id, r.model_version)), dl, dataset=r.dataset)
    return {
        "round": r.round,
        "model_version": r.model_version,
        "accuracy": float(acc),
        "loss": float(loss)
    }

# ---------- endpoints ----------
@app.get("/health")
def health(): return {"ok": True, "service": "fl-service", "dataset": "pathmnist"}

@app.get("/fl/dataset-info")
def dataset_info():
    import numpy as np
    tr, val, te = get_pathmnist_splits()
    labels = _data_cache_labels()
    unique, counts = np.unique(labels, return_counts=True)
    class_labels = {
        0: "adipose",
        1: "background",
        2: "debris",
        3: "lymphocytes",
        4: "mucus",
        5: "smooth muscle",
        6: "normal colon mucosa",
        7: "cancer-associated stroma",
        8: "colorectal adenocarcinoma epithelium"
    }
    class_distribution = [
        {"class_id": int(c), "label": class_labels.get(int(c), f"Class {c}"), "count": int(cnt), "percentage": round((int(cnt) / len(labels)) * 100, 2)}
        for c, cnt in zip(unique, counts)
    ]
    return {
        "dataset": "PathMNIST",
        "source": "MedMNIST v2",
        "available": True,
        "num_classes": 9,
        "total_samples": len(tr) + len(val) + len(te),
        "train_samples": len(tr),
        "val_samples": len(val),
        "test_samples": len(te),
        "dimensions": "28x28",
        "channels": 3,
        "class_labels": class_labels,
        "class_distribution": class_distribution
    }

def _data_cache_labels():
    from data_loader import _DATA_CACHE
    if "train_labels" in _DATA_CACHE:
        return _DATA_CACHE["train_labels"]
    get_pathmnist_splits()
    return _DATA_CACHE["train_labels"]

@app.get("/fl/dataset/samples")
def dataset_samples(split: str = "train", class_id: int = None, page: int = 1, page_size: int = 24):
    """Serve real PathMNIST image thumbnails as base64 PNG data URLs."""
    import base64
    from io import BytesIO
    from PIL import Image
    from data_loader import NPZ_PATH
    import numpy as np

    raw = np.load(NPZ_PATH)
    images_key = f"{split}_images"
    labels_key = f"{split}_labels"
    if images_key not in raw:
        return {"error": f"Invalid split: {split}"}

    images = raw[images_key]
    labels = raw[labels_key].squeeze()

    indices = np.arange(len(labels))
    if class_id is not None and class_id in range(9):
        mask = (labels == class_id)
        indices = indices[mask]

    total_filtered = len(indices)
    start_idx = max(0, (page - 1) * page_size)
    end_idx = min(total_filtered, start_idx + page_size)
    page_indices = indices[start_idx:end_idx]

    class_labels = {
        0: "adipose", 1: "background", 2: "debris", 3: "lymphocytes",
        4: "mucus", 5: "smooth muscle", 6: "normal colon mucosa",
        7: "cancer-associated stroma", 8: "colorectal adenocarcinoma epithelium"
    }

    samples = []
    for idx in page_indices:
        arr = images[idx]
        im = Image.fromarray(arr)
        # 28x28 is compact; encode to base64
        buf = BytesIO()
        im.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        cid = int(labels[idx])
        samples.append({
            "index": int(idx),
            "class_id": cid,
            "class_name": class_labels.get(cid, f"Class {cid}"),
            "image_data": f"data:image/png;base64,{b64}"
        })

    return {
        "split": split,
        "class_id": class_id,
        "page": page,
        "page_size": page_size,
        "total_samples": total_filtered,
        "total_pages": (total_filtered + page_size - 1) // page_size if total_filtered > 0 else 1,
        "samples": samples
    }

@app.get("/fl/dataset/partition-preview")
def partition_preview(distribution: str = "non_iid", num_clients: int = 5, alpha: float = 0.5, seed: int = 42):
    """Simulate client partitioning and return per-client sample counts and class histograms."""
    from data_loader import partition_data, _DATA_CACHE
    import numpy as np

    num_clients = max(1, min(10, num_clients))
    partitions = partition_data(distribution=distribution, num_clients=num_clients, alpha=alpha, seed=seed)
    labels = _DATA_CACHE["train_labels"]

    class_names = [
        "adipose", "background", "debris", "lymphocytes",
        "mucus", "smooth muscle", "normal colon", "stroma", "epithelium"
    ]

    client_summaries = []
    total_allocated = 0
    all_indices = []

    for i, p in enumerate(partitions):
        part_labels = labels[p]
        p_len = len(p)
        total_allocated += p_len
        all_indices.extend(p)

        counts = [int(np.sum(part_labels == c)) for c in range(9)]
        client_summaries.append({
            "client_id": f"client_{i+1:03d}",
            "sample_count": p_len,
            "class_counts": counts,
            "class_distribution": {class_names[c]: counts[c] for c in range(9)}
        })

    is_exact_cover = (total_allocated == len(labels)) and (len(set(all_indices)) == len(labels))

    return {
        "distribution": distribution,
        "num_clients": num_clients,
        "alpha": alpha,
        "seed": seed,
        "total_dataset_samples": len(labels),
        "total_allocated": total_allocated,
        "no_duplicates_or_missing": is_exact_cover,
        "clients": client_summaries
    }

@app.post("/fl/init")
def init(r: InitReq):
    torch.manual_seed(r.seed)
    p = gpath(r.run_id, 0)
    if not p.exists():
        model = get_model(r.dataset)
        _save(model.state_dict(), p)
    return {"model_version": 0, "run_id": r.run_id}

@app.post("/fl/train", status_code=202)
def train(r: TrainReq, bg: BackgroundTasks):
    bg.add_task(run_step, r.step_id, do_train, r)
    return {"accepted": True}

@app.post("/fl/train-sync")
def train_sync(r: TrainReq):
    """Synchronous train endpoint for direct task execution by worker."""
    try:
        res = do_train(r)
        return {"status": "done", "result": res}
    except FileNotFoundError as e:
        print(f"[fl-service] train-sync 404: {e}")
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        print(f"[fl-service] train-sync 400: {e}")
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        print(f"[fl-service] train-sync 500: {e}")
        raise HTTPException(status_code=500, detail="Local training failed")

@app.post("/fl/aggregate", status_code=202)
def aggregate(r: AggReq, bg: BackgroundTasks):
    bg.add_task(run_step, r.step_id, do_aggregate, r)
    return {"accepted": True}

@app.post("/fl/aggregate-sync")
def aggregate_sync(r: AggReq):
    try:
        res = do_aggregate(r)
        return {"status": "done", "result": res}
    except FileNotFoundError as e:
        print(f"[fl-service] aggregate-sync 404: {e}")
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        print(f"[fl-service] aggregate-sync 400: {e}")
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        print(f"[fl-service] aggregate-sync 500: {e}")
        raise HTTPException(status_code=500, detail="Aggregation failed")

@app.post("/fl/evaluate", status_code=202)
def evaluate_ep(r: EvalReq, bg: BackgroundTasks):
    bg.add_task(run_step, r.step_id, do_eval, r)
    return {"accepted": True}

@app.post("/fl/evaluate-sync")
def evaluate_sync(r: EvalReq):
    try:
        res = do_eval(r)
        return {"status": "done", "result": res}
    except FileNotFoundError as e:
        print(f"[fl-service] evaluate-sync 404: {e}")
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        print(f"[fl-service] evaluate-sync 400: {e}")
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        print(f"[fl-service] evaluate-sync 500: {e}")
        raise HTTPException(status_code=500, detail="Evaluation failed")
