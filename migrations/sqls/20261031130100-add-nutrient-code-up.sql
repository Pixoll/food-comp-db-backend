-- Código del nutriente tal como aparece entre <> en la fila 3 de la hoja "Composición alimentos" del Excel BDCA
-- (por ejemplo WATER o PROCNT). La importación lo usa para saber a qué nutriente corresponde cada columna.
-- Puede repetirse con otra unidad: ENERC existe en kJ y en kcal.
alter table nutrient
    add column code varchar(16) null check (code is null or code != '') after id,
    add unique key nutrient_code_unit (code, measurement_unit);

update nutrient as n
    join (
        select 'Humedad (agua)' as name, 'g' as unit, 'WATER' as code
        union all select 'Energía', 'kJ', 'ENERC'
        union all select 'Energía', 'kcal', 'ENERC'
        union all select 'Carbohidratos totales', 'g', 'CHOCDF'
        union all select 'Carbohidratos disponibles', 'g', 'CHOAVLDF'
        union all select 'Proteína', 'g', 'PROCNT'
        union all select 'Lípidos totales', 'g', 'FATCE'
        union all select 'Fibra alimentaria total', 'g', 'FIBTG'
        union all select 'Alcohol', 'g', 'ALC'
        union all select 'Ácidos orgánicos totales', 'g', 'AO'
        union all select 'Polioles totales', 'g', 'POLYL'
        union all select 'Cenizas', 'g', 'ASH'
        union all select 'Ácidos grasos saturados', 'g', 'FASAT'
        union all select 'Ácidos grasos monoinsaturados', 'g', 'FAMS'
        union all select 'Ácidos grasos poliinsaturados', 'g', 'FAPU'
        union all select 'Ácidos grasos trans', 'g', 'FATRN'
        union all select 'Colesterol', 'g', 'CHOL'
        union all select 'C 18:2 n6', 'g', 'F18D2CN6'
        union all select 'C 18:3 n3', 'g', 'F18D3N3'
        union all select 'Cálcio (Ca)', 'mg', 'CA'
        union all select 'Hierro (Fe)', 'mg', 'FE'
        union all select 'Sodio (Na)', 'mg', 'NA'
        union all select 'Magnesio (Mg)', 'mg', 'MG'
        union all select 'Fósforo (P)', 'mg', 'P'
        union all select 'Potasio (K)', 'mg', 'K'
        union all select 'Manganeso (Mn)', 'µg', 'MN'
        union all select 'Zinc (Zn)', 'mg', 'ZN'
        union all select 'Cobre (Cu)', 'mg', 'CU'
        union all select 'Selenio (Se)', 'µg', 'SE'
        union all select 'Vitamina A (RAE)', 'µg', 'RAE'
        union all select 'Vitamina D (calciferol, D2+D3)', 'µg', 'VITD'
        union all select 'Vitamina E (α-tocoferol)', 'mg', 'VITE'
        union all select 'Vitamina B1 (tiamina)', 'mg', 'THIA'
        union all select 'Vitamina B2 (riboflavina)', 'mg', 'RIBF'
        union all select 'Niacina', 'mg', 'NIA'
        union all select 'Vitamina B6, total (piridoxina)', 'mg', 'VITB6-'
        union all select 'Vitamina B12 (cobalamina)', 'µg', 'VITB12'
        union all select 'Vitamina C (ácido ascórbico)', 'mg', 'VITC'
    ) as c on c.name = n.name and c.unit = n.measurement_unit
set n.code = c.code;
