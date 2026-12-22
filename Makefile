NPM ?= npm

.DEFAULT_GOAL := help
.PHONY: help install dev build preview test typecheck clean

help: ## Affiche les commandes disponibles
	@echo "Atelier Pictural - Commandes disponibles :"
	@echo "  make install    Installe les dependances (npm ci)"
	@echo "  make dev        Lance le serveur de developpement Vite"
	@echo "  make build      Verifie les types TypeScript et genere le bundle dist/"
	@echo "  make preview    Previsualise le build de production"
	@echo "  make test       Execute les 23 tests Vitest (couleur, analyse, outils, pipeline)"
	@echo "  make typecheck  Verifie le typage TypeScript sans generer de fichiers"
	@echo "  make clean      Supprime dist/"

install:
	$(NPM) ci

dev:
	$(NPM) run dev

build:
	$(NPM) run build

preview:
	$(NPM) run preview

test:
	$(NPM) test

typecheck:
	$(NPM) run typecheck

clean:
	node -e "require('node:fs').rmSync('dist', { recursive: true, force: true })"
