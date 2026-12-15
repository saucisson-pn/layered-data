# Layered Data en dix minutes

Layered Data est un atelier web où les définitions sont des données :
un formalisme est une ⟪layer⟫, un modèle est une ⟪layer⟫, et les
couches s'empilent par ⟪refinement⟫. Une seule règle lit toute la
pile : ⟪first-wins⟫ - une couche voit ses parents, et la première
valeur rencontrée sur la marche est la valeur.

## Une couche est un bloc de définitions nommé

Le langage écrit une ⟪layer⟫ par bloc. Voici le formalisme `graph`
entier du corpus - des nœuds, des arcs, et rien d'autre :

```
layer graph
  specification
    graph
      abstract node
      abstract arc
```

- `layer graph` nomme la ⟪layer⟫.
- `specification` déclare ce que fournit un graphe : ici deux membres
  ⟪abstract⟫, `node` et `arc`.
- ⟪abstract⟫ signifie : pas encore de valeur - une ⟪layer⟫ enfant la
  fournira.

## Le raffinement : une couche enfant complète ses parents

Une ⟪layer⟫ raffine une autre par `refines` - l'enfant voit tout ce
que ses parents voient, la ⟪reference⟫ `@graph` gardant sa cible
ouverte jusqu'à la lecture (⟪late-binding⟫). La couche `dag` du corpus
est un `graph` dont les arcs ont une direction :

```
layer dag refines @graph
  specification
    dag
      extend arc
        override direction = "forward"
```

- `extend arc` continue le membre du parent.
- `override direction` donne à l'arc ⟪abstract⟫ sa valeur.

Empilez dix raffinements : chaque ⟪layer⟫ reste petite. `dag` dit une
seule chose, ses parents disent le reste.

## La première définition l'emporte

Quand deux parents définissent la même ⟪address⟫, la lecture suit
l'ordre de ⟪refinement⟫ et la PREMIÈRE valeur rencontrée l'emporte -
déterministe, par les données, jamais par une heuristique du moteur.
L'ordre, c'est la liste `refines` de la couche : l'auteur écrit
l'ordre, l'atelier lui obéit.

## Le corpus est la preuve

Tous les formalismes de l'atelier - réseaux de Petri, automates,
hypergraphes, circuits logiques - sont écrits dans ce seul langage,
empilés par ⟪refinement⟫. La page hiérarchie dessine le graphe
complet ; la page formalisme lit la source de n'importe quelle
couche. Rien n'est codé en dur : ce que les pages comptent est ce que
le corpus contient.

## Où aller ensuite

- La hiérarchie : le graphe complet de raffinement du corpus.
- Un formalisme : `graph`, `dag`, ou n'importe quelle ⟪layer⟫ de la
  liste.
- La page d'installation : lancer l'atelier localement.
