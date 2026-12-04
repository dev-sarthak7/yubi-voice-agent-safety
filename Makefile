# Convenience wrapper. The canonical one-command path is docker compose.
.PHONY: install generate migrate seed demo dev worker test bench up down build

install:
	npm install
	cd frontend && npm install

generate:
	npm run generate

migrate:
	npm run migrate:deploy

seed:
	npm run seed

demo:
	npm run seed:demo

dev:
	npm run dev

worker:
	npm run worker

test:
	npm test

bench:
	npm run bench -- --count 500 --concurrency 8 --label bench-c8

build:
	npm run build
	cd frontend && npm run build

up:
	docker compose up --build

down:
	docker compose down -v

