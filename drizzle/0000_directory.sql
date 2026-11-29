CREATE TABLE districts (
  name TEXT PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE agencies (
  licence TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  district TEXT REFERENCES districts(name),
  phone TEXT,
  email TEXT,
  source TEXT NOT NULL,
  status TEXT,
  snapshot TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX agency_district ON agencies(district);
--> statement-breakpoint
CREATE TABLE imports (
  snapshot TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  licence TEXT NOT NULL REFERENCES agencies(licence),
  author TEXT NOT NULL,
  display_name TEXT NOT NULL,
  overall INTEGER NOT NULL CHECK(overall BETWEEN 1 AND 5),
  hotel INTEGER CHECK(hotel BETWEEN 1 AND 5),
  transport INTEGER CHECK(transport BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (licence, author)
);
--> statement-breakpoint
CREATE TABLE agency_hotels (
  id INTEGER PRIMARY KEY,
  licence TEXT NOT NULL REFERENCES agencies(licence),
  author TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  source TEXT,
  notes TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX hotel_agency ON agency_hotels(licence);
--> statement-breakpoint
CREATE TABLE agency_transport (
  id INTEGER PRIMARY KEY,
  licence TEXT NOT NULL REFERENCES agencies(licence),
  author TEXT NOT NULL,
  name TEXT NOT NULL,
  route TEXT NOT NULL,
  source TEXT,
  notes TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX transport_agency ON agency_transport(licence);
