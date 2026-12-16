import os
from pathlib import Path
import numpy as np
import torch
from torch.utils.data import Dataset, DataLoader
from torchvision import transforms
from partition import dirichlet_partition

MEDMNIST_DIR = Path(os.getenv("MEDMNIST_DIR", Path(__file__).parent / "data" / "medmnist"))
NPZ_PATH = MEDMNIST_DIR / "pathmnist.npz"

class PathMNISTDataset(Dataset):
    """PyTorch Dataset wrapper for PathMNIST npz data."""
    def __init__(self, images, labels, transform=None):
        self.images = images  # shape (N, 28, 28, 3), uint8
        self.labels = labels.squeeze().astype(np.int64)  # shape (N,)
        self.transform = transform

    def __len__(self):
        return len(self.images)

    def __getitem__(self, idx):
        img = self.images[idx]
        lbl = self.labels[idx]
        if self.transform:
            img = self.transform(img)
        return img, lbl

_DATA_CACHE = {}

def get_pathmnist_splits():
    """Load train, val, test datasets from local pathmnist.npz."""
    if "loaded" in _DATA_CACHE:
        return _DATA_CACHE["train"], _DATA_CACHE["val"], _DATA_CACHE["test"]

    if not NPZ_PATH.exists():
        raise FileNotFoundError(f"PathMNIST dataset not found at {NPZ_PATH}. Please ensure it is downloaded.")

    raw = np.load(NPZ_PATH)
    
    transform_train = transforms.Compose([
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.5, 0.5, 0.5], std=[0.5, 0.5, 0.5])
    ])
    transform_eval = transforms.Compose([
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.5, 0.5, 0.5], std=[0.5, 0.5, 0.5])
    ])

    train_ds = PathMNISTDataset(raw['train_images'], raw['train_labels'], transform=transform_train)
    val_ds = PathMNISTDataset(raw['val_images'], raw['val_labels'], transform=transform_eval)
    test_ds = PathMNISTDataset(raw['test_images'], raw['test_labels'], transform=transform_eval)

    _DATA_CACHE["loaded"] = True
    _DATA_CACHE["train"] = train_ds
    _DATA_CACHE["val"] = val_ds
    _DATA_CACHE["test"] = test_ds
    _DATA_CACHE["train_labels"] = raw['train_labels'].squeeze()

    return train_ds, val_ds, test_ds

def partition_data(distribution="non_iid", num_clients=5, alpha=0.5, seed=42):
    """
    Partition PathMNIST training split across clients.
    distribution: 'iid' or 'non_iid'
    num_clients: 1 to 10
    alpha: Dirichlet concentration parameter for non_iid
    seed: random seed for reproducibility
    """
    key = (distribution, num_clients, alpha, seed)
    if key in _DATA_CACHE:
        return _DATA_CACHE[key]

    train_ds, _, _ = get_pathmnist_splits()
    labels = _DATA_CACHE["train_labels"]
    num_samples = len(labels)

    if distribution == "iid":
        rng = np.random.default_rng(seed)
        indices = rng.permutation(num_samples)
        shards = np.array_split(indices, num_clients)
        client_partitions = [np.array(sorted(s)) for s in shards]
    else:
        client_partitions = dirichlet_partition(labels, num_clients, alpha=alpha, seed=seed)

    _DATA_CACHE[key] = client_partitions
    return client_partitions
