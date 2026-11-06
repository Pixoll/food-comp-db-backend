-- Falla si ya hay alimentos con códigos de menos de 8 caracteres.
alter table food
    drop check food_code_check,
    modify column code char(8) not null,
    add check (code = upper(code) and length(code) = 8);
