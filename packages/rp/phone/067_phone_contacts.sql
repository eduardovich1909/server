CREATE TABLE regal_phone_contact_books (
  phone_id text PRIMARY KEY REFERENCES regal_phone_identities(phone_id),
  revision bigint NOT NULL CHECK (revision > 0)
);
CREATE TABLE regal_phone_contacts (
  book_phone_id text NOT NULL REFERENCES regal_phone_contact_books(phone_id),
  target_phone_id text NOT NULL REFERENCES regal_phone_identities(phone_id),
  PRIMARY KEY (book_phone_id, target_phone_id),
  CHECK (book_phone_id <> target_phone_id)
);
