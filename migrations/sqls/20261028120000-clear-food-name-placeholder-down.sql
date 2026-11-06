-- Vuelve a poner el relleno. Afecta también a los alimentos creados después del up que no tengan nombre.
update food
set food_name = 'nombre comun'
where food_name is null;

update food
set common_name = 'nombre comun'
where common_name is null;
