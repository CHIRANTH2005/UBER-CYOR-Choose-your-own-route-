import psycopg2
from config import DB_PARAMS

def init_db():
    conn = psycopg2.connect(**DB_PARAMS)
    try:
        cur = conn.cursor()
        cur.execute("""
        CREATE TABLE IF NOT EXISTS riders (
            id SERIAL PRIMARY KEY,
            name VARCHAR(255) UNIQUE
        );
        """)

        cur.execute("""
        CREATE TABLE IF NOT EXISTS drivers (
            id SERIAL PRIMARY KEY,
            name VARCHAR(255),
            current_place_id INT,
            status VARCHAR(20)
        );
        """)

        cur.execute("""
        CREATE TABLE IF NOT EXISTS rides (
            id SERIAL PRIMARY KEY,
            rider_id INT REFERENCES riders(id),
            origin_place_id INT,
            destination_place_id INT,
            price NUMERIC(10,2),
            status VARCHAR(20),
            driver_id INT
        );
        """)

        # Insert 10 drivers randomly if table empty
        cur.execute("SELECT COUNT(*) FROM drivers;")
        if cur.fetchone()[0] == 0:
            import random
            for i in range(10):
                place_id = random.randint(1,15)
                cur.execute("INSERT INTO drivers (name, current_place_id, status) VALUES (%s,%s,'waiting')", (f'Driver{i+1}',place_id))

        conn.commit()
        cur.close()
        print("DB initialized.")
    finally:
        conn.close()

if __name__ == "__main__":
    init_db()
