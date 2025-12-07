from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import psycopg2
from typing import List

from config import DB_PARAMS, BASE_FARE, RATE_PER_KM
from graph_logic import calculate_path_distance_km, price_from_distance_km, get_places_list

app = FastAPI()

# ---------- CORS ----------
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- DATABASE HELPER ----------
def get_db():
    return psycopg2.connect(**DB_PARAMS)

# ---------- MODELS ----------
class LoginRequest(BaseModel):
    name: str
    origin_place_id: int
    destination_place_id: int

class ResolveRouteRequest(BaseModel):
    rider_name: str
    origin_place_id: int
    destination_place_id: int
    route_nodes: List[int]

class RequestRide(BaseModel):
    rider_name: str
    origin_place_id: int
    destination_place_id: int
    price: float

# ---------- HELPER FUNCTIONS ----------
def get_or_create_rider(cur, name: str) -> int:
    cur.execute("SELECT id FROM riders WHERE name = %s;", (name,))
    row = cur.fetchone()
    if row:
        return row[0]
    cur.execute("INSERT INTO riders (name) VALUES (%s) RETURNING id;", (name,))
    return cur.fetchone()[0]

# ---------- ENDPOINTS ----------
@app.get("/places")
def list_places():
    return {"places": get_places_list()}

@app.get("/drivers")
def list_drivers():
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id, name, current_place_id, status FROM drivers ORDER BY id ASC;"
        )
        rows = cur.fetchall()
        cur.close()
        drivers = [
            {
                "id": r[0],
                "name": r[1],
                "current_place_id": r[2],
                "status": r[3],
            }
            for r in rows
        ]
        return {"drivers": drivers}
    finally:
        conn.close()

@app.post("/login")
def login(data: LoginRequest):
    conn = get_db()
    try:
        cur = conn.cursor()
        rider_id = get_or_create_rider(cur, data.name)
        conn.commit()
        cur.close()
        return {
            "rider_id": rider_id,
            "origin_place_id": data.origin_place_id,
            "destination_place_id": data.destination_place_id,
        }
    finally:
        conn.close()

@app.post("/resolve-route")
def resolve_route(req: ResolveRouteRequest):
    distance_km = calculate_path_distance_km(req.route_nodes)
    price = price_from_distance_km(distance_km, BASE_FARE, RATE_PER_KM)
    return {
        "route_nodes": req.route_nodes,
        "distance_km": distance_km,
        "price": price,
    }

@app.post("/request_ride")
def request_ride(req: RequestRide):
    conn = get_db()
    try:
        cur = conn.cursor()
        rider_id = get_or_create_rider(cur, req.rider_name)
        cur.execute("""
            INSERT INTO rides (rider_id, origin_place_id, destination_place_id, price, status, driver_id)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id;
        """, (rider_id, req.origin_place_id, req.destination_place_id, req.price, "pending", None))
        ride_id = cur.fetchone()[0]
        conn.commit()
        cur.close()
        return {"ride_id": ride_id, "status": "pending"}
    finally:
        conn.close()

@app.get("/ride/status")
def ride_status(ride_id: int):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT status, driver_id, price FROM rides WHERE id = %s;", (ride_id,))
        row = cur.fetchone()
        cur.close()
        if not row:
            return {"error": "ride_not_found"}
        status, driver_id, price = row
        return {
            "ride_id": ride_id,
            "status": status,
            "driver_id": driver_id,
            "price": float(price) if price is not None else None
        }
    finally:
        conn.close()

@app.post("/ride/complete")
def complete_ride(ride_id: int):
    """
    Mark a ride as completed and return the updated ride and driver info.
    Frontend can call this when the simulated trip animation ends.
    """
    conn = get_db()
    try:
        cur = conn.cursor()

        # 1) Get ride with its driver and destination
        cur.execute(
            "SELECT driver_id, destination_place_id FROM rides WHERE id = %s;",
            (ride_id,),
        )
        row = cur.fetchone()
        if not row:
            cur.close()
            return {"error": "ride_not_found"}

        driver_id, dest_place_id = row

        # 2) Mark ride as completed
        cur.execute(
            """
            UPDATE rides
            SET status = 'completed'
            WHERE id = %s;
            """,
            (ride_id,),
        )

        # 3) If there is a driver, set back to waiting and move them to destination
        if driver_id is not None:
            cur.execute(
                """
                UPDATE drivers
                SET status = 'waiting', current_place_id = %s
                WHERE id = %s;
                """,
                (dest_place_id, driver_id),
            )

        conn.commit()
        cur.close()

        return {
            "ride_id": ride_id,
            "status": "completed",
            "driver_id": driver_id,
            "driver_new_place_id": dest_place_id,
        }

    finally:
        conn.close()


@app.post("/match_next")
def match_next():
    conn = get_db()
    try:
        cur = conn.cursor()

        # 1) Find the oldest pending ride
        cur.execute(
            "SELECT id, destination_place_id FROM rides "
            "WHERE status = 'pending' ORDER BY id ASC LIMIT 1;"
        )
        ride_row = cur.fetchone()
        if not ride_row:
            cur.close()
            return {"message": "no_pending_rides"}

        ride_id, dest_place_id = ride_row

        # 2) Find a waiting driver (simple: first waiting)
        cur.execute(
            "SELECT id, name, current_place_id FROM drivers "
            "WHERE status = 'waiting' ORDER BY id ASC LIMIT 1;"
        )
        driver_row = cur.fetchone()
        if not driver_row:
            cur.close()
            return {"message": "no_available_drivers", "ride_id": ride_id}

        driver_id, driver_name, driver_place_id = driver_row

        # 3) Assign driver to ride
        cur.execute(
            """
            UPDATE rides
            SET status = 'assigned', driver_id = %s
            WHERE id = %s;
            """,
            (driver_id, ride_id),
        )

        # 4) Mark driver as on_trip (keep current_place_id for now)
        cur.execute(
            """
            UPDATE drivers
            SET status = 'on_trip'
            WHERE id = %s;
            """,
            (driver_id,),
        )

        conn.commit()
        cur.close()

        return {
            "ride_id": ride_id,
            "status": "assigned",
            "driver_id": driver_id,
            "driver_name": driver_name,
            "driver_current_place_id": driver_place_id,
            "ride_destination_place_id": dest_place_id,
        }

    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=7001)
