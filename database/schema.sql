-- Hajj Agency Viewer, MySQL 8.0.19+.
CREATE TABLE IF NOT EXISTS districts (
  name VARCHAR(100) PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS imports (
  id TINYINT UNSIGNED PRIMARY KEY,
  snapshot CHAR(64) CHARACTER SET ascii NOT NULL,
  metadata JSON NOT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT one_current_edition CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agencies (
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  address TEXT,
  district VARCHAR(100),
  phone VARCHAR(180),
  email VARCHAR(255),
  source VARCHAR(2048) NOT NULL,
  status VARCHAR(100),
  snapshot CHAR(64) CHARACTER SET ascii NOT NULL,
  INDEX edition_licence (snapshot, licence),
  FOREIGN KEY (district) REFERENCES districts(name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_hotels (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  author VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  name VARCHAR(180) NOT NULL,
  city VARCHAR(180) NOT NULL,
  notes TEXT NOT NULL,
  source VARCHAR(2048),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_transport (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  author VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  name VARCHAR(180) NOT NULL,
  route VARCHAR(180) NOT NULL,
  notes TEXT NOT NULL,
  source VARCHAR(2048),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS reviews (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  author VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  display_name VARCHAR(60) NOT NULL,
  overall TINYINT UNSIGNED NOT NULL CHECK (overall BETWEEN 1 AND 5),
  hotel TINYINT UNSIGNED CHECK (hotel BETWEEN 1 AND 5),
  transport TINYINT UNSIGNED CHECK (transport BETWEEN 1 AND 5),
  comment VARCHAR(1400) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY reviewer_per_agency (licence, author),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_profiles (
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  season_label VARCHAR(80),
  min_package_price DECIMAL(12,2) NULL,
  package_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  male_pilgrims INT UNSIGNED NOT NULL DEFAULT 0,
  female_pilgrims INT UNSIGNED NOT NULL DEFAULT 0,
  total_historical_pilgrims INT UNSIGNED NOT NULL DEFAULT 0,
  past_years_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  lead_summary JSON NULL,
  owners JSON NULL,
  staff_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  staff JSON NULL,
  bank_info JSON NULL,
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_packages (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  season VARCHAR(60) NOT NULL,
  title VARCHAR(255) NOT NULL,
  price DECIMAL(12,2) NULL,
  price_display VARCHAR(40) NOT NULL,
  duration VARCHAR(100),
  flight_out VARCHAR(160),
  flight_return VARCHAR(160),
  makkah_stay VARCHAR(160),
  makkah_distance VARCHAR(100),
  makkah_meals VARCHAR(200),
  makkah_second_stay VARCHAR(160),
  madinah_stay VARCHAR(160),
  madinah_distance VARCHAR(100),
  madinah_meals VARCHAR(200),
  mina_meals VARCHAR(160),
  mina_category VARCHAR(100),
  mina_zone VARCHAR(100),
  features JSON NULL,
  INDEX pkg_licence (licence),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_yearly_stats (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  stat_type ENUM('hajj', 'prereg') NOT NULL,
  year_label VARCHAR(40) NOT NULL,
  year_num SMALLINT UNSIGNED NULL,
  pilgrims INT UNSIGNED NOT NULL,
  UNIQUE KEY agency_year_stat (licence, stat_type, year_label),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agency_demographics (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  licence CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  season VARCHAR(60) NOT NULL,
  category ENUM('gender', 'age', 'division', 'profession') NOT NULL,
  label VARCHAR(160) NOT NULL,
  pilgrims INT UNSIGNED NOT NULL,
  percentage DECIMAL(5,2) NULL,
  UNIQUE KEY agency_demo (licence, season, category, label),
  FOREIGN KEY (licence) REFERENCES agencies(licence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
