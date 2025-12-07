from typing import List, Dict, Tuple

# Simple in-memory graph for 15 Bangalore areas
PLACES = [
    (1, "Jayanagar"),
    (2, "Basavanagudi"),
    (3, "Koramangala"),
    (4, "Indiranagar"),
    (5, "Whitefield"),
    (6, "HSR Layout"),
    (7, "BTM Layout"),
    (8, "JP Nagar"),
    (9, "Malleshwaram"),
    (10, "Rajajinagar"),
    (11, "Banashankari"),
    (12, "Marathahalli"),
    (13, "Hebbal"),
    (14, "Electronic City"),
    (15, "Yelahanka"),
]

# Adjacency list with distances in km (dummy but consistent), undirected
EDGES: Dict[int, List[Tuple[int, float]]] = {
    1: [(2, 2.0), (8, 3.0), (11, 4.0)],
    2: [(1, 2.0), (9, 6.0)],
    3: [(6, 2.0), (7, 2.5), (4, 4.0)],
    4: [(3, 4.0), (12, 6.0)],
    5: [(12, 5.0)],
    6: [(3, 2.0), (7, 1.5), (14, 5.0)],
    7: [(3, 2.5), (6, 1.5), (8, 2.0), (11, 3.0)],
    8: [(1, 3.0), (7, 2.0), (11, 2.5)],
    9: [(2, 6.0), (10, 3.0), (13, 7.0)],
    10: [(9, 3.0)],
    11: [(1, 4.0), (7, 3.0), (8, 2.5)],
    12: [(4, 6.0), (5, 5.0)],
    13: [(9, 7.0), (15, 6.0)],
    14: [(6, 5.0)],
    15: [(13, 6.0)],
}

def calculate_path_distance_km(path_nodes: List[int]) -> float:
    """Sum distances along a path like [1,3,7,...]."""
    if len(path_nodes) < 2:
        return 0.0
    total = 0.0
    for i in range(len(path_nodes) - 1):
        a = path_nodes[i]
        b = path_nodes[i + 1]
        total += _edge_distance(a, b)
    return total

def _edge_distance(a: int, b: int) -> float:
    neighbors = EDGES.get(a, [])
    for (nbr, dist) in neighbors:
        if nbr == b:
            return dist
    # If direct edge not found, treat as 0 for MVP
    return 0.0

def price_from_distance_km(distance_km: float, base_fare: float, rate_per_km: float) -> float:
    return round(base_fare + distance_km * rate_per_km, 2)

def get_places_list():
    return [{"id": pid, "name": name} for (pid, name) in PLACES]
