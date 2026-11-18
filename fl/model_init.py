import os
import torch
import torch.nn as nn

MODEL_DIR = os.path.join(os.path.dirname(__file__), 'models')
os.makedirs(MODEL_DIR, exist_ok=True)

class SimpleMLP(nn.Module):
    def __init__(self, input_dim=2, hidden_dim=16, output_dim=2):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(input_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, output_dim)
        )
    def forward(self, x):
        return self.net(x)

def init_model(round_idx: int = 0):
    model = SimpleMLP()
    path = os.path.join(MODEL_DIR, f'model_{round_idx}.pth')
    torch.save(model.state_dict(), path)
    print(f'Initialized model for round {round_idx} at {path}')
    return path

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--round', type=int, default=0, help='Round index for initialization')
    args = parser.parse_args()
    init_model(args.round)

