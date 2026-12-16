"""
End-to-end verification test for PathMNIST integration with FedAvg and FedProx.
Tests:
1. Data loading (89996 train, 10004 val, 7180 test).
2. IID partitioning and Non-IID Dirichlet partitioning (no client overlap).
3. 2 rounds of FedAvg local training and aggregation on PathMNISTCNN.
4. 2 rounds of FedProx local training with proximal term mu=0.01.
5. Global test dataset evaluation.
"""
import os, shutil
from pathlib import Path
import numpy as np
import torch
from torch.utils.data import DataLoader, Subset

from data_loader import get_pathmnist_splits, partition_data
from fl_core import PathMNISTCNN, local_train, fedavg, evaluate

def run_test():
    print("=== Step 1: Loading PathMNIST Splits ===")
    train_ds, val_ds, test_ds = get_pathmnist_splits()
    assert len(train_ds) == 89996, f"Expected 89996 train samples, got {len(train_ds)}"
    assert len(val_ds) == 10004, f"Expected 10004 val samples, got {len(val_ds)}"
    assert len(test_ds) == 7180, f"Expected 7180 test samples, got {len(test_ds)}"
    print(f"✓ PathMNIST splits verified: Train={len(train_ds)}, Val={len(val_ds)}, Test={len(test_ds)}")

    print("\n=== Step 2: Testing IID & Non-IID Partitioning ===")
    num_clients = 5
    iid_parts = partition_data(distribution="iid", num_clients=num_clients, seed=42)
    assert len(iid_parts) == num_clients
    # Check no overlap
    all_iid_indices = np.concatenate(iid_parts)
    assert len(all_iid_indices) == len(set(all_iid_indices)), "Detected overlap in IID partitions!"
    print(f"✓ IID Partitions: {[len(p) for p in iid_parts]} (sum={len(all_iid_indices)}, unique={len(set(all_iid_indices))})")

    non_iid_parts = partition_data(distribution="non_iid", num_clients=num_clients, alpha=0.5, seed=42)
    assert len(non_iid_parts) == num_clients
    all_non_iid_indices = np.concatenate(non_iid_parts)
    assert len(all_non_iid_indices) == len(set(all_non_iid_indices)), "Detected overlap in Non-IID partitions!"
    print(f"✓ Non-IID Partitions (alpha=0.5): {[len(p) for p in non_iid_parts]} (sum={len(all_non_iid_indices)})")

    print("\n=== Step 3: Testing FedAvg Training (2 Rounds, 3 Clients Selected) ===")
    model = PathMNISTCNN(in_channels=3, num_classes=9)
    global_state = model.state_dict()
    test_loader = DataLoader(test_ds, batch_size=256, shuffle=False)

    init_acc, init_loss = evaluate(global_state, test_loader, dataset="pathmnist")
    print(f"Initial Model (Random Weights) Test Acc: {init_acc:.4f}, Loss: {init_loss:.4f}")

    for round_idx in range(1, 3):
        updates = []
        selected_clients = [0, 1, 2]
        for c in selected_clients:
            shard = non_iid_parts[c][:500]  # Take 500 samples per client for fast, deterministic unit test
            dl = DataLoader(Subset(train_ds, shard.tolist()), batch_size=64, shuffle=True)
            state, n, loss, acc = local_train(global_state, dl, epochs=1, lr=0.01, mu=0.0, dataset="pathmnist")
            updates.append((state, n))
            print(f"  Round {round_idx} Client {c}: Train Loss={loss:.4f}, Acc={acc:.4f}, Samples={n}")
        global_state = fedavg(updates)
        acc, loss = evaluate(global_state, test_loader, dataset="pathmnist")
        print(f"✓ FedAvg Round {round_idx} Completed -> Global Test Acc: {acc:.4f}, Loss: {loss:.4f}")
    assert acc > init_acc, f"Global accuracy did not improve: init={init_acc}, final={acc}"

    print("\n=== Step 4: Testing FedProx Training (mu=0.01) ===")
    for round_idx in range(1, 3):
        updates = []
        selected_clients = [2, 3, 4]
        for c in selected_clients:
            shard = non_iid_parts[c][:500]
            dl = DataLoader(Subset(train_ds, shard.tolist()), batch_size=64, shuffle=True)
            state, n, loss, acc = local_train(global_state, dl, epochs=1, lr=0.01, mu=0.01, dataset="pathmnist")
            updates.append((state, n))
            print(f"  FedProx Round {round_idx} Client {c}: Train Loss={loss:.4f}, Acc={acc:.4f}, Samples={n}")
        global_state = fedavg(updates)
        acc, loss = evaluate(global_state, test_loader, dataset="pathmnist")
        print(f"✓ FedProx Round {round_idx} Completed -> Global Test Acc: {acc:.4f}, Loss: {loss:.4f}")

    print("\n=== ALL PATHMNIST FL TESTS PASSED SUCCESSFULLY! ===")

if __name__ == "__main__":
    run_test()
