-- Advertise quote requests carry a short note (sites, placement, dates). Other topics leave it null.
ALTER TABLE signups ADD COLUMN note TEXT;
