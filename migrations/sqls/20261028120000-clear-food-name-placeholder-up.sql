-- La migración update-food rellenó food_name (y common_name si venía vacío) con el texto 'nombre comun'.
-- Ambas columnas aceptan null, así que el relleno solo hace que la interfaz muestre "nombre comun" como nombre.
update food
set food_name = null
where food_name = 'nombre comun';

update food
set common_name = null
where common_name = 'nombre comun';
