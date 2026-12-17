import os
import torch
import torch.nn as nn
import torch.nn.functional as F

class MLP(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc1 = nn.Linear(784, 200)
        self.fc2 = nn.Linear(200, 10)

    def forward(self, x):
        return self.fc2(F.relu(self.fc1(x.view(x.size(0), -1))))

class PathMNISTCNN(nn.Module):
    """
    Lightweight CNN tailored for PathMNIST: 28x28 RGB images, 9 disease classes.
    """
    def __init__(self, in_channels=3, num_classes=9):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(in_channels, 16, kernel_size=3, padding=1),
            nn.BatchNorm2d(16),
            nn.ReLU(),
            nn.MaxPool2d(2, 2),  # 28x28 -> 14x14

            nn.Conv2d(16, 32, kernel_size=3, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(),
            nn.MaxPool2d(2, 2),  # 14x14 -> 7x7

            nn.Conv2d(32, 64, kernel_size=3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(),
            nn.AdaptiveAvgPool2d((4, 4))  # 64 x 4 x 4 = 1024
        )
        self.classifier = nn.Sequential(
            nn.Linear(64 * 4 * 4, 128),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(128, num_classes)
        )

    def forward(self, x):
        feat = self.features(x)
        feat = feat.view(feat.size(0), -1)
        return self.classifier(feat)

def get_model(dataset="pathmnist"):
    """Return appropriate model based on dataset or FL_MODEL env var."""
    fl_model = os.getenv("FL_MODEL", "").lower()
    if fl_model == "simple":
        from fl.model_init import SimpleMLP
        return SimpleMLP()
    elif fl_model == "mnist" or dataset == "mnist":
        return MLP()
    else:
        # Default for healthcare orchestrator is PathMNISTCNN
        return PathMNISTCNN(in_channels=3, num_classes=9)

def local_train(global_state, loader, epochs, lr, mu=0.0, device="cpu", dataset="pathmnist"):
    """Local training: FedAvg when mu=0, FedProx when mu>0."""
    model = get_model(dataset).to(device)
    model.load_state_dict(global_state)

    g = [p.detach().clone() for p in model.parameters()]
    opt = torch.optim.SGD(model.parameters(), lr=lr, momentum=0.9, weight_decay=1e-4)

    model.train()
    tot_loss, correct, total_samples = 0.0, 0, 0

    for _ in range(epochs):
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            opt.zero_grad()
            out = model(x)
            loss = F.cross_entropy(out, y)

            if mu > 0:
                loss = loss + (mu / 2) * sum(
                    ((p - q) ** 2).sum()
                    for p, q in zip(model.parameters(), g)
                )

            loss.backward()
            opt.step()

            tot_loss += loss.item() * len(y)
            pred = out.argmax(dim=1)
            correct += (pred == y).sum().item()
            total_samples += len(y)

    train_acc = correct / max(total_samples, 1)
    train_loss = tot_loss / max(total_samples, 1)

    return (
        {k: v.cpu() for k, v in model.state_dict().items()},
        total_samples // max(epochs, 1),
        train_loss,
        train_acc
    )

def fedavg(updates):
    """Weighted aggregation based on the number of samples."""
    total = sum(n for _, n in updates)
    if total == 0:
        raise ValueError("Cannot aggregate 0 total samples")
    out = {}

    for k in updates[0][0]:
        if updates[0][0][k].is_floating_point():
            out[k] = sum(
                s[k] * (n / total)
                for s, n in updates
            )
        else:
            out[k] = updates[0][0][k]

    return out

@torch.no_grad()
def evaluate(state, loader, device="cpu", dataset="pathmnist"):
    model = get_model(dataset).to(device)
    model.load_state_dict(state)
    model.eval()

    correct, loss, n = 0, 0.0, 0

    for x, y in loader:
        x, y = x.to(device), y.to(device)
        o = model(x)
        loss += F.cross_entropy(o, y, reduction="sum").item()
        correct += (o.argmax(dim=1) == y).sum().item()
        n += len(y)

    return correct / max(n, 1), loss / max(n, 1)
