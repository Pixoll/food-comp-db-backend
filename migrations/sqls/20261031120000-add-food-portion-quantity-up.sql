-- portion_quantity se agregó editando 20261004150847-update-food después de que esa migración ya se había aplicado,
-- así que las bases que la corrieron antes no tienen la columna. Se agrega aquí solo si falta.
create procedure temp_add_portion_quantity()
begin
    if not exists (
        select 1
        from information_schema.columns
        where table_schema = database()
          and table_name = 'food'
          and column_name = 'portion_quantity') then

        alter table food
            add column
                portion_quantity int unsigned null check (portion_quantity is null or portion_quantity > 0) after others;
    end if;
end;

call temp_add_portion_quantity();

drop procedure temp_add_portion_quantity;
